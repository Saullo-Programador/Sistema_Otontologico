const DEFAULT_TIMEOUT_MS = 45_000;

export class AiError extends Error {
  constructor(message, { status = 0, provider = '', raw = '' } = {}) {
    super(message);
    this.name = 'AiError';
    this.status = status;
    this.provider = provider;
    this.raw = raw;
  }
}

function describeStatus(status, provider) {
  if (status === 401 || status === 403) return `A chave da API do ${provider} esta invalida ou sem permissao.`;
  if (status === 404) return `O modelo configurado nao existe mais no ${provider}.`;
  if (status === 413) return `A conversa ficou longa demais para o ${provider}.`;
  if (status === 429) return `Limite de uso do ${provider} atingido.`;
  if (status >= 500) return `O servico do ${provider} esta instavel no momento.`;
  return `Falha ao chamar o ${provider} (HTTP ${status}).`;
}

async function postJson({ url, headers, body, fetchImpl, timeoutMs = DEFAULT_TIMEOUT_MS }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const raw = await response.text();
    let data = {};
    try {
      data = raw ? JSON.parse(raw) : {};
    } catch {
      data = {};
    }
    return { response, raw, data };
  } finally {
    clearTimeout(timer);
  }
}

function openAiToolSchema(schema) {
  if (schema && typeof schema === 'object' && !Array.isArray(schema)) {
    const out = {};
    for (const [key, value] of Object.entries(schema)) {
      if (key === 'type') out.type = String(value).toLowerCase();
      else out[key] = openAiToolSchema(value);
    }
    return out;
  }
  return schema;
}

function toOpenAiTools(tools) {
  if (!tools?.length) return undefined;
  return tools.map((tool) => ({
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description || '',
      parameters: openAiToolSchema(tool.parameters || { type: 'OBJECT', properties: {} }),
    },
  }));
}

/**
 * Conversa com um provedor compativel com a API OpenAI (Groq, OpenAI, Ollama...).
 * `tools` no formato Gemini-like {name, description, parameters} e convertido.
 */
export async function callOpenAiCompatible({
  baseUrl,
  apiKey,
  model,
  systemPrompt,
  history = [],
  tools = [],
  temperature = 0.4,
  maxRounds = 4,
  onToolCall,
  fetchImpl = fetch,
  provider = 'IA',
  timeoutMs,
}) {
  if (!apiKey && !/localhost|127\.0\.0\.1/.test(baseUrl || '')) {
    throw new AiError(`Nenhuma chave de API do ${provider} configurada.`, { provider });
  }
  if (!model) throw new AiError(`Nenhum modelo do ${provider} configurado.`, { provider });

  const messages = [{ role: 'system', content: systemPrompt }];
  for (const item of history) {
    messages.push({ role: item.role === 'assistant' ? 'assistant' : 'user', content: item.text });
  }

  const body = { model, messages, temperature };
  const mappedTools = toOpenAiTools(tools);
  if (mappedTools) body.tools = mappedTools;

  const toolCalls = [];
  for (let round = 0; round < maxRounds; round += 1) {
    let result;
    try {
      result = await postJson({
        url: `${String(baseUrl).replace(/\/+$/, '')}/chat/completions`,
        headers: { Authorization: `Bearer ${apiKey}` },
        body,
        fetchImpl,
        timeoutMs,
      });
    } catch (error) {
      throw new AiError(
        error?.name === 'AbortError'
          ? `O ${provider} demorou demais para responder.`
          : `Nao foi possivel falar com o ${provider}.`,
        { provider, raw: String(error?.message || '') },
      );
    }

    const { response, raw, data } = result;
    if (!response.ok) {
      const message = data?.error?.message || raw.slice(0, 300);
      throw new AiError(describeStatus(response.status, provider), {
        status: response.status,
        provider,
        raw: message,
      });
    }

    const message = data?.choices?.[0]?.message;
    if (!message) throw new AiError(`Resposta vazia do ${provider}.`, { provider });

    const calls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
    if (!calls.length) {
      return { text: String(message.content || '').trim(), provider, model, toolCalls };
    }

    messages.push({ role: 'assistant', content: message.content || '', tool_calls: calls });
    for (const call of calls) {
      const name = call.function?.name;
      let args = {};
      try {
        args = call.function?.arguments ? JSON.parse(call.function.arguments) : {};
      } catch {
        args = {};
      }
      toolCalls.push({ name, args });
      let output;
      try {
        output = await onToolCall(name, args || {});
      } catch (error) {
        output = { sucesso: false, erro: error.message || 'Erro ao executar a acao.' };
      }
      messages.push({
        role: 'tool',
        tool_call_id: call.id,
        content: JSON.stringify(output ?? {}),
      });
    }
  }

  return { text: '', provider, model, toolCalls };
}

function toGeminiTools(tools) {
  if (!tools?.length) return undefined;
  return [
    {
      functionDeclarations: tools.map((tool) => ({
        name: tool.name,
        description: tool.description || '',
        parameters: tool.parameters || { type: 'OBJECT', properties: {} },
      })),
    },
  ];
}

/** Conversa com o Gemini (function calling no formato nativo). */
export async function callGemini({
  apiKey,
  model,
  systemPrompt,
  history = [],
  tools = [],
  temperature = 0.4,
  maxRounds = 4,
  onToolCall,
  fetchImpl = fetch,
  timeoutMs,
}) {
  if (!apiKey) throw new AiError('Nenhuma chave de API do Gemini configurada.', { provider: 'Gemini' });
  if (!model) throw new AiError('Nenhum modelo do Gemini configurado.', { provider: 'Gemini' });

  const contents = history
    .map((item) => ({ role: item.role === 'assistant' ? 'model' : 'user', parts: [{ text: item.text }] }))
    .map((item) => (item.role === 'user' ? item : item));
  while (contents.length && contents[contents.length - 1].role === 'model') contents.pop();

  const toolCalls = [];
  for (let round = 0; round < maxRounds; round += 1) {
    const body = {
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents,
      generationConfig: { temperature },
    };
    const geminiTools = toGeminiTools(tools);
    if (geminiTools) {
      body.tools = geminiTools;
      body.toolConfig = { functionCallingConfig: { mode: 'AUTO' } };
    }

    let result;
    try {
      result = await postJson({
        url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
        headers: {},
        body,
        fetchImpl,
        timeoutMs,
      });
    } catch (error) {
      throw new AiError(
        error?.name === 'AbortError'
          ? 'O Gemini demorou demais para responder.'
          : 'Nao foi possivel falar com o Gemini.',
        { provider: 'Gemini', raw: String(error?.message || '') },
      );
    }

    const { response, raw, data } = result;
    if (!response.ok) {
      throw new AiError(describeStatus(response.status, 'Gemini'), {
        status: response.status,
        provider: 'Gemini',
        raw: (data?.error?.message || raw).slice(0, 300),
      });
    }

    const candidate = data?.candidates?.[0];
    const parts = candidate?.content?.parts || [];
    const text = parts
      .filter((part) => part.text && !part.thought)
      .map((part) => part.text)
      .join('\n')
      .trim();
    const calls = parts.filter((part) => part.functionCall);

    if (!calls.length) {
      return { text, provider: 'Gemini', model, toolCalls };
    }

    contents.push({ role: 'model', parts: calls.map((part) => ({ functionCall: part.functionCall })) });
    const responses = [];
    for (const part of calls) {
      const { name, args } = part.functionCall;
      toolCalls.push({ name, args: args || {} });
      let output;
      try {
        output = await onToolCall(name, args || {});
      } catch (error) {
        output = { sucesso: false, erro: error.message || 'Erro ao executar a acao.' };
      }
      responses.push({ functionResponse: { name, response: output ?? {} } });
    }
    contents.push({ role: 'user', parts: responses });
  }

  return { text: '', provider: 'Gemini', model, toolCalls };
}

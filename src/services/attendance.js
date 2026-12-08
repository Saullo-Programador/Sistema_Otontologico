import { ValidationError } from '../schema.js';

const NOTICE_LIMIT = 200;

function preview(text) {
  return String(text || '').replace(/\s+/g, ' ').trim().slice(0, NOTICE_LIMIT);
}

function jidFor(conversation) {
  if (conversation.jid) return conversation.jid;
  const phone = String(conversation.phone || '').replace(/\D/g, '');
  return phone ? `${phone}@s.whatsapp.net` : '';
}

/**
 * Liga WhatsApp, conversas e IA.
 *
 * - mensagem recebida: grava no historico e responde pela IA (se a conversa
 *   nao estiver pausada e nao for mensagem antiga de sincronizacao);
 * - falha de todos os provedores: grava na fila de recuperacao e avisa o painel;
 * - transferencia para humano: pausa SOMENTE aquela conversa e avisa o
 *   responsavel configurado;
 * - humano responde pelo painel: pausa a IA e envia pelo WhatsApp.
 */
export function createAttendance({
  store,
  scheduling,
  conversations,
  aiAgent,
  aiRecovery = null,
  whatsapp = null,
  broadcast = () => {},
  onNotice = () => {},
  now = () => new Date(),
}) {
  const chains = new Map();

  /** `whatsapp` pode ser o servico ou uma funcao que devolve o servico atual. */
  function wa() {
    return typeof whatsapp === 'function' ? whatsapp() : whatsapp;
  }

  function settings() {
    return store.getSettings();
  }

  function emitNotice(type, message, details = {}) {
    const notice = { type, message: String(message || ''), at: now().toISOString(), ...details };
    onNotice(notice);
    return notice;
  }

  function queueFor(conversationId, task) {
    const key = String(conversationId || 'geral');
    const previous = chains.get(key) || Promise.resolve();
    const next = previous.then(task, task);
    chains.set(
      key,
      next.catch(() => {}),
    );
    return next;
  }

  function patientFor(conversation) {
    if (conversation.patientId) {
      const linked = store.getById('patients', conversation.patientId);
      if (linked) return linked;
    }
    return scheduling?.findPatientByPhone?.(conversation.phone) || null;
  }

  async function sendText(conversation, text) {
    const service = wa();
    if (!service) {
      throw Object.assign(new Error('O WhatsApp nao esta disponivel neste servidor.'), { status: 409 });
    }
    const jid = jidFor(conversation);
    if (!jid) throw new ValidationError('Conversa sem telefone para envio.', 'phone');
    await service.sendText(jid, text);
    return conversations.recordOutgoing({ conversation, text: String(text).slice(0, 4000) });
  }

  function notifyOwner(conversation, reason) {
    const target = String(settings().notifyPhone || '').replace(/\D/g, '');
    const text = [
      'Atendimento humano solicitado no Sistema Odontologico.',
      `Paciente: ${conversation.name || conversation.phone}`,
      `Telefone: ${conversation.phone}`,
      `Motivo: ${reason || 'nao informado'}`,
      'Abra o painel em Atendimento para continuar a conversa.',
    ].join('\n');

    if (!target || !wa()) {
      emitNotice('transfer', `Conversa de ${conversation.name || conversation.phone} aguardando atendimento humano.`, {
        conversationId: conversation.id,
        reason,
      });
      return Promise.resolve(false);
    }

    return Promise.resolve()
      .then(() => wa().sendText(`${target}@s.whatsapp.net`, text))
      .then(() => true)
      .catch((error) => {
        emitNotice(
          'transfer',
          `Conversa de ${conversation.name || conversation.phone} aguardando humano (aviso ao responsavel falhou: ${error.message}).`,
          { conversationId: conversation.id, reason },
        );
        return false;
      });
  }

  async function transfer(conversationId, reason = 'Paciente pediu atendimento humano.') {
    const conversation = conversations.getById(conversationId);
    if (!conversation) throw new ValidationError('Conversa nao encontrada.', 'conversationId');
    const updated = conversations.pause(conversation.id, reason);
    conversations.addNote(conversation.id, `Transferido para atendimento humano: ${reason}`);
    store.audit('transferir_humano', {
      entity: 'conversations',
      entityId: conversation.id,
      actor: 'ia',
      details: String(reason).slice(0, 200),
    });
    await notifyOwner(updated || conversation, reason);
    return updated || conversation;
  }

  /** Erro de configuracao (sem chave, chave invalida, modelo inexistente): nao adianta repetir. */
  function isConfigError(error) {
    if (!error) return false;
    if (error.provider === 'sistema') return true;
    const status = Number(error.status) || 0;
    return status === 401 || status === 403 || status === 404;
  }

  /** Leva a conversa para atendimento humano na hora, sem gastar tentativas da fila. */
  async function escalateConfig(conversation, reason) {
    const current = conversations.getById(conversation.id) || conversation;
    if (current.aiPaused) return current;
    const cleanReason = String(reason || 'IA indisponivel por configuracao.').slice(0, 300);
    const updated = conversations.pause(conversation.id, cleanReason);
    conversations.addNote(conversation.id, `Transferido para atendimento humano: ${reason}`);
    emitNotice(
      'ai_config',
      `${reason || 'IA indisponivel por configuracao.'} A conversa de ${current.name || current.phone} foi para atendimento humano.`,
      { conversationId: conversation.id, reason: String(reason || '') },
    );
    await notifyOwner(updated || current, reason);
    return updated || current;
  }

  async function respond(conversationId) {
    const conversation = conversations.getById(conversationId);
    if (!conversation) return null;
    if (conversation.aiPaused) return null;
    if (!aiAgent) {
      throw new Error('A IA nao esta configurada neste servidor.');
    }
    if (aiAgent.providerOrder && aiAgent.providerOrder().length === 0) {
      const error = Object.assign(
        new Error('Nenhuma chave de IA configurada em Configuracoes > IA.'),
        { provider: 'sistema', status: 0 },
      );
      await escalateConfig(conversation, error.message);
      throw error;
    }

    const history = conversations.history(conversation.id, 30);
    const lastIncoming = history.filter((item) => item.direction === 'in').at(-1);
    let result;
    try {
      result = await aiAgent.respond({
        conversation,
        patient: patientFor(conversation),
        history,
        onTransfer: (reason) => transfer(conversation.id, reason),
        now: now(),
      });
    } catch (error) {
      if (isConfigError(error)) {
        await escalateConfig(conversation, error.message);
        throw error;
      }
      aiRecovery?.enqueue({
        conversationId: conversation.id,
        phone: conversation.phone,
        jid: conversation.jid,
        text: preview(lastIncoming?.text || '') || '[midia recebida]',
        error: error?.message || 'Falha na IA.',
      });
      emitNotice(
        'ai_error',
        `A IA nao conseguiu responder ${conversation.name || conversation.phone}. A mensagem ficou na fila de recuperacao.`,
        { conversationId: conversation.id, reason: error?.message || '' },
      );
      throw error;
    }

    const text = String(result?.text || '').trim();
    if (!text) {
      emitNotice('ai_empty', `A IA ficou sem resposta para ${conversation.name || conversation.phone}.`, {
        conversationId: conversation.id,
      });
      return null;
    }

    const current = conversations.getById(conversation.id) || conversation;
    const sent = await sendText(current, text);
    return { ...sent, provider: result?.provider, toolCalls: result?.toolCalls || [] };
  }

  async function handleIncoming(payload, { backlog = false } = {}) {
    const { phone, jid, name, text, media, at, messageId } = payload || {};
    if (!phone) return null;
    const { conversation, duplicate } = conversations.recordIncoming({ phone, jid, name, text, media, at, messageId });
    if (duplicate) return { conversation, reply: null, skipped: 'duplicada' };
    broadcast('conversations:stats', conversations.stats());

    if (backlog) return { conversation, reply: null, skipped: 'backlog' };
    if (!String(text || '').trim() && !media) return { conversation, reply: null, skipped: 'vazia' };
    if (conversation.aiPaused) return { conversation, reply: null, skipped: 'pausada' };
    if (settings().aiEnabled === false) {
      const escalated = await escalateConfig(conversation, 'IA desligada nas configuracoes.');
      return { conversation: escalated, reply: null, skipped: 'ia_desligada' };
    }

    let reply;
    try {
      reply = await queueFor(conversation.id, () => respond(conversation.id));
    } catch (error) {
      if (isConfigError(error)) {
        return {
          conversation: conversations.getById(conversation.id) || conversation,
          reply: null,
          skipped: 'ia_config',
        };
      }
      throw error;
    }
    return { conversation, reply };
  }

  async function handleOwnMessage({ phone, jid, name, text, at }) {
    if (!phone || !String(text || '').trim()) return null;
    const conversation = conversations.ensureForPhone({ phone, jid, name });
    const { message } = conversations.recordOutgoing({ conversation, text, at });
    const current = conversations.getById(conversation.id) || conversation;
    if (!current.aiPaused) {
      conversations.pause(current.id, 'Atendimento manual pelo WhatsApp');
    }
    store.audit('mensagem_manual_whatsapp', {
      entity: 'conversations',
      entityId: conversation.id,
      actor: 'painel',
      details: preview(text),
    });
    return { conversation: current, message };
  }

  async function sendFromPanel(conversationId, text) {
    const conversation = conversations.getById(conversationId);
    if (!conversation) throw new ValidationError('Conversa nao encontrada.', 'conversationId');
    const clean = String(text || '').trim();
    if (!clean) throw new ValidationError('Escreva a mensagem antes de enviar.', 'text');
    // Envia primeiro: se o WhatsApp estiver desconectado, a IA continua como estava.
    const sent = await sendText(conversation, clean.slice(0, 4000));
    const current = conversations.getById(conversation.id) || sent.conversation || conversation;
    if (!current.aiPaused) {
      conversations.pause(current.id, 'Atendimento manual pelo painel');
    }
    return { ...sent, conversation: conversations.getById(conversation.id) || current };
  }

  async function recover(item) {
    const conversation = item.conversationId
      ? conversations.getById(item.conversationId)
      : conversations.getByPhone(item.phone);
    if (!conversation) throw new Error('Conversa da fila nao existe mais.');
    if (conversation.aiPaused) return null;
    if (settings().aiEnabled === false) {
      await escalateConfig(conversation, 'IA desligada nas configuracoes.');
      return null;
    }
    try {
      return await respond(conversation.id);
    } catch (error) {
      // Erro de configuracao ja foi escalado para humano: nao conta tentativa.
      if (isConfigError(error)) return null;
      throw error;
    }
  }

  async function onProviderExhausted(item, error) {
    const conversation = item.conversationId ? conversations.getById(item.conversationId) : null;
    if (!conversation) return;
    const reason = `IA indisponivel: ${error?.message || item.lastError || 'falha nos provedores'}`;
    conversations.pause(conversation.id, reason.slice(0, 300));
    conversations.addNote(conversation.id, `Transferido para atendimento humano: ${reason}`);
    emitNotice('ai_exhausted', `A IA falhou varias vezes em ${conversation.name || conversation.phone}. A conversa foi para atendimento humano.`, {
      conversationId: conversation.id,
    });
    await notifyOwner(conversation, reason);
  }

  function status() {
    const service = wa();
    return {
      whatsapp: service ? service.getStatus() : { status: 'disabled', qr: null, me: null, error: null },
      conversations: conversations.stats(),
      recovery: aiRecovery ? aiRecovery.pending().length : 0,
      ai: aiAgent
        ? {
            configured: aiAgent.providerOrder().length > 0,
            providers: aiAgent.providerOrder(),
            enabled: Boolean(settings().aiEnabled),
          }
        : { configured: false, providers: [], enabled: false },
    };
  }

  return {
    handleIncoming,
    handleOwnMessage,
    sendFromPanel,
    respond,
    transfer,
    recover,
    onProviderExhausted,
    status,
    notifyOwner,
  };
}

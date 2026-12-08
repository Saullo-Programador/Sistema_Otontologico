import { get, post } from '../api.js';
import { escapeHtml, formatDateTime, toast } from '../ui.js';

const ui = {
  container: null,
  state: null,
  socket: null,
  boundSocket: null,
  selectedId: '',
  filter: '',
  loading: false,
  timer: null,
};

const STATUS_LABEL = {
  disconnected: 'Desconectado',
  connecting: 'Conectando…',
  qr: 'Aguardando leitura do QR Code',
  connected: 'Conectado',
  disabled: 'WhatsApp desativado neste servidor',
};

export function renderAtendimento(container, state, { socket } = {}) {
  ui.container = container;
  ui.state = state;
  ui.socket = socket || null;

  if (container.dataset.mounted !== '1') {
    container.dataset.mounted = '1';
    container.innerHTML = markup();
    bind(container);
  }
  bindSocket();
  refreshAll();
}

function markup() {
  return `
    <div class="grid cols-4">
      <div class="stat"><div class="stat-label">Pacientes</div><div class="stat-value" id="stat-patients">—</div></div>
      <div class="stat"><div class="stat-label">Consultas hoje</div><div class="stat-value" id="stat-appointments">—</div></div>
      <div class="stat"><div class="stat-label">Conversas abertas</div><div class="stat-value" id="stat-conversations">—</div></div>
      <div class="stat"><div class="stat-label">Aguardando humano</div><div class="stat-value" id="stat-waiting">—</div></div>
    </div>

    <div class="card wa-card" id="wa-card">
      <div class="wa-head">
        <div>
          <h2>WhatsApp <span class="dot" id="wa-dot"></span></h2>
          <p class="hint" id="wa-status">Carregando conexão…</p>
        </div>
        <div class="wa-actions">
          <button class="btn" type="button" id="wa-connect">Conectar</button>
          <button class="btn danger" type="button" id="wa-logout" hidden>Desconectar número</button>
        </div>
      </div>
      <div class="wa-qr" id="wa-qr-box" hidden>
        <img id="wa-qr" alt="QR Code para conectar o WhatsApp" />
        <p class="hint">No celular da clínica: WhatsApp → Aparelhos conectados → Conectar aparelho.</p>
      </div>
      <p class="hint" id="wa-error" hidden></p>
    </div>

    <div class="card ai-card" id="ai-card" hidden>
      <div class="wa-head">
        <div>
          <h2>Inteligência artificial</h2>
          <p class="hint" id="ai-status">—</p>
        </div>
        <button class="btn" type="button" id="ai-retry">Reprocessar fila</button>
      </div>
    </div>

    <div class="chat-layout">
      <div class="card conv-panel">
        <div class="conv-head">
          <h2>Conversas</h2>
          <input id="conv-search" type="search" placeholder="Buscar por nome ou telefone" autocomplete="off" />
        </div>
        <div id="conv-list" class="conv-list"><p class="empty">Carregando conversas…</p></div>
      </div>

      <div class="card chat-panel">
        <div class="chat-head">
          <div class="chat-who">
            <strong id="chat-name">Selecione uma conversa</strong>
            <span class="hint" id="chat-phone"></span>
            <span class="tag warn" id="chat-paused" hidden>Humano no atendimento</span>
          </div>
          <div class="chat-actions" id="chat-actions" hidden>
            <button class="btn" type="button" id="chat-pause">Pausar IA</button>
            <button class="btn" type="button" id="chat-resume" hidden>Devolver para IA</button>
            <button class="btn" type="button" id="chat-transfer">Transferir</button>
          </div>
        </div>
        <div class="chat-messages" id="chat-messages">
          <p class="empty">As mensagens do WhatsApp aparecem aqui.</p>
        </div>
        <form class="chat-form" id="chat-form">
          <textarea id="chat-input" rows="2" maxlength="4000" placeholder="Escreva uma mensagem para o paciente" disabled></textarea>
          <button class="btn primary" type="submit" id="chat-send" disabled>Enviar</button>
        </form>
      </div>
    </div>
  `;
}

function bind(container) {
  container.querySelector('#wa-connect').addEventListener('click', connectWhatsApp);
  container.querySelector('#wa-logout').addEventListener('click', logoutWhatsApp);
  container.querySelector('#ai-retry').addEventListener('click', retryRecovery);

  let searchTimer = null;
  container.querySelector('#conv-search').addEventListener('input', (event) => {
    ui.filter = event.target.value.trim();
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => loadConversations(), 250);
  });

  container.querySelector('#conv-list').addEventListener('click', (event) => {
    const item = event.target.closest('[data-conversation]');
    if (!item) return;
    openConversation(item.dataset.conversation);
  });

  container.querySelector('#chat-form').addEventListener('submit', sendMessage);
  container.querySelector('#chat-pause').addEventListener('click', () =>
    changePause(true, 'Pausada pelo painel'),
  );
  container.querySelector('#chat-resume').addEventListener('click', () => changePause(false));
  container.querySelector('#chat-transfer').addEventListener('click', () =>
    transferConversation('Transferida pelo painel'),
  );
}

function bindSocket() {
  if (!ui.socket || ui.boundSocket === ui.socket) return;
  ui.boundSocket = ui.socket;
  const socket = ui.boundSocket;
  socket.on('whatsapp:status', (status) => renderWhatsApp(status));
  socket.on('whatsapp:qr', ({ qr }) => renderQr(qr));
  socket.on('conversations:stats', (stats) => renderStats({ conversations: stats }));
  socket.on('conversations:changed', () => scheduleConversationsRefresh());
  socket.on('ai:notice', (notice) => {
    toast(notice?.message || 'Aviso da IA.', notice?.type === 'ai_error' ? 'error' : 'ok');
    refreshAi();
  });
  socket.on('disconnect', () => renderWhatsApp({ status: 'connecting', error: 'Reconectando ao servidor local…' }));
}

function scheduleConversationsRefresh() {
  clearTimeout(ui.timer);
  ui.timer = setTimeout(() => {
    loadConversations();
    if (ui.selectedId) loadMessages(ui.selectedId, { quiet: true });
    refreshAi();
  }, 150);
}

async function refreshAll() {
  await Promise.allSettled([refreshStats(), refreshAi(), loadConversations(), refreshWhatsApp()]);
}

async function refreshStats() {
  try {
    const data = await get('/api/state');
    ui.state = { ...(ui.state || {}), ...data };
    renderStats({ stats: data.stats, conversations: data.conversations });
  } catch {
    /* 401 já trata o bloqueio global */
  }
}

function renderStats(info = {}) {
  const stats = info.stats || ui.state?.stats || {};
  const conversations = info.conversations || ui.state?.conversations || {};
  setText('#stat-patients', stats.patients ?? 0);
  setText('#stat-appointments', stats.appointmentsToday ?? 0);
  setText('#stat-conversations', conversations.conversations ?? stats.conversations ?? 0);
  setText('#stat-waiting', conversations.waitingHuman ?? 0);
}

async function refreshWhatsApp() {
  try {
    const data = await get('/api/whatsapp/status');
    renderWhatsApp(data.whatsapp);
  } catch {
    renderWhatsApp({ status: 'disabled', error: 'Não foi possível consultar o WhatsApp.' });
  }
}

function renderWhatsApp(status = {}) {
  const dot = ui.container?.querySelector('#wa-dot');
  const text = ui.container?.querySelector('#wa-status');
  const error = ui.container?.querySelector('#wa-error');
  const connect = ui.container?.querySelector('#wa-connect');
  const logout = ui.container?.querySelector('#wa-logout');
  if (!dot) return;

  const state = status.status || 'disconnected';
  dot.className = `dot ${state === 'connected' ? 'ok' : state === 'qr' || state === 'connecting' ? '' : 'bad'}`;
  const me = status.me?.name || status.me?.number;
  text.textContent =
    state === 'connected'
      ? `${STATUS_LABEL[state]}${me ? ` como ${me}` : ''}. A IA responde automaticamente.`
      : STATUS_LABEL[state] || state;

  if (state === 'qr' && status.qr) renderQr(status.qr);
  else ui.container.querySelector('#wa-qr-box').hidden = true;

  connect.hidden = state === 'connected' || state === 'qr' || state === 'connecting';
  logout.hidden = state !== 'connected';
  if (status.error) {
    error.hidden = false;
    error.textContent = status.error;
  } else {
    error.hidden = true;
  }
}

function renderQr(qr) {
  const box = ui.container?.querySelector('#wa-qr-box');
  const img = ui.container?.querySelector('#wa-qr');
  if (!box || !img) return;
  if (!qr) {
    box.hidden = true;
    return;
  }
  img.src = qr;
  box.hidden = false;
}

async function refreshAi() {
  try {
    const data = await get('/api/attendance/status');
    const card = ui.container?.querySelector('#ai-card');
    const text = ui.container?.querySelector('#ai-status');
    if (!card) return;
    const ai = data.ai || {};
    const pending = Number(data.recovery || 0);
    const configured = Boolean(ai.configured);
    card.hidden = configured && !pending;
    text.textContent = !configured
      ? 'Nenhuma chave de IA configurada. Abra Configurações → IA e salve a chave da Groq ou do Gemini.'
      : `${pending ? `${pending} mensagem(ns) na fila de recuperação. ` : ''}Provedores: ${(ai.providers || []).join(', ') || 'nenhum'}.`;
    if (data.whatsapp) renderWhatsApp(data.whatsapp);
  } catch {
    /* opcional */
  }
}

async function loadConversations() {
  try {
    const data = await get(`/api/conversations?q=${encodeURIComponent(ui.filter)}`);
    renderConversationList(data.conversations || []);
    if (!ui.selectedId && data.conversations?.length) {
      openConversation(data.conversations[0].id);
    }
  } catch (error) {
    const list = ui.container?.querySelector('#conv-list');
    if (list) list.innerHTML = `<p class="empty">${escapeHtml(error.message)}</p>`;
  }
}

function renderConversationList(items) {
  const list = ui.container?.querySelector('#conv-list');
  if (!list) return;
  if (!items.length) {
    list.innerHTML = `<p class="empty">${ui.filter ? 'Nenhuma conversa encontrada.' : 'Nenhuma conversa ainda. Conecte o WhatsApp para começar.'}</p>`;
    return;
  }
  list.innerHTML = items
    .map(
      (item) => `
      <button class="conv-item ${item.id === ui.selectedId ? 'active' : ''}" data-conversation="${item.id}" type="button">
        <span class="conv-avatar">${escapeHtml((item.patientName || item.name || item.phone || '?').slice(0, 1).toUpperCase())}</span>
        <span class="conv-body">
          <span class="conv-top">
            <strong>${escapeHtml(item.patientName || item.name || item.phone)}</strong>
            <small>${item.lastMessageAt ? formatDateTime(item.lastMessageAt) : ''}</small>
          </span>
          <span class="conv-bottom">
            <span class="conv-preview">${escapeHtml(item.lastMessageText || 'Sem mensagens')}</span>
            ${item.aiPaused ? '<span class="tag warn">Humano</span>' : ''}
            ${item.unread ? `<span class="badge">${item.unread}</span>` : ''}
          </span>
        </span>
      </button>`,
    )
    .join('');
}

async function openConversation(id) {
  ui.selectedId = id;
  ui.container?.querySelectorAll('[data-conversation]').forEach((item) => {
    item.classList.toggle('active', item.dataset.conversation === id);
  });
  await loadMessages(id);
  document.querySelector('#chat-input')?.focus();
}

async function loadMessages(id, { quiet = false } = {}) {
  if (!id || id !== ui.selectedId) return;
  if (ui.loading && !quiet) return;
  ui.loading = true;
  try {
    const data = await get(`/api/conversations/${id}/messages`);
    const conversation = data.conversation || {};
    renderChatHeader(conversation);
    renderMessages(data.messages || []);
    if (!quiet) {
      // atualiza o contador de não lidas na lista
      const item = ui.container?.querySelector(`[data-conversation="${id}"] .badge`);
      if (item) item.remove();
    }
  } catch (error) {
    if (!quiet) toast(error.message, 'error');
  } finally {
    ui.loading = false;
  }
}

function renderChatHeader(conversation) {
  const name = ui.container?.querySelector('#chat-name');
  const phone = ui.container?.querySelector('#chat-phone');
  const paused = ui.container?.querySelector('#chat-paused');
  const actions = ui.container?.querySelector('#chat-actions');
  const pause = ui.container?.querySelector('#chat-pause');
  const resume = ui.container?.querySelector('#chat-resume');
  const input = ui.container?.querySelector('#chat-input');
  const send = ui.container?.querySelector('#chat-send');
  if (!name) return;

  name.textContent = conversation.patientName || conversation.name || conversation.phone || 'Conversa';
  phone.textContent = conversation.phone || '';
  paused.hidden = !conversation.aiPaused;
  if (conversation.aiPaused) paused.textContent = conversation.pauseReason || 'Humano no atendimento';
  actions.hidden = false;
  pause.hidden = Boolean(conversation.aiPaused);
  resume.hidden = !conversation.aiPaused;
  input.disabled = false;
  send.disabled = false;
}

function renderMessages(messages) {
  const box = ui.container?.querySelector('#chat-messages');
  if (!box) return;
  if (!messages.length) {
    box.innerHTML = '<p class="empty">Nenhuma mensagem nesta conversa.</p>';
    return;
  }
  const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  box.innerHTML = messages
    .map((message) => {
      if (message.direction === 'system') {
        return `<div class="msg-note">${escapeHtml(message.text || '')}</div>`;
      }
      const side = message.direction === 'out' ? 'out' : 'in';
      const media = message.media?.kind ? `<span class="msg-media">[${escapeHtml(message.media.kind)}]</span>` : '';
      return `<div class="msg ${side}">
        <div class="msg-bubble">${media}${escapeHtml(message.text || '')}</div>
        <small>${formatDateTime(message.at)}</small>
      </div>`;
    })
    .join('');
  if (atBottom) box.scrollTop = box.scrollHeight;
}

async function connectWhatsApp() {
  const button = ui.container?.querySelector('#wa-connect');
  button.disabled = true;
  try {
    const data = await post('/api/whatsapp/connect');
    renderWhatsApp(data.whatsapp);
    toast('Conexão iniciada. Leia o QR Code com o celular da clínica.');
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    button.disabled = false;
  }
}

async function logoutWhatsApp() {
  if (!window.confirm('Desconectar o número do WhatsApp? Será preciso ler o QR Code de novo.')) return;
  try {
    const data = await post('/api/whatsapp/logout');
    renderWhatsApp(data.whatsapp);
    toast('WhatsApp desconectado.');
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function retryRecovery() {
  try {
    const result = await post('/api/ai/recovery/process');
    toast(`Fila reprocessada: ${result.processed || 0} resolvida(s), ${result.failed || 0} com falha.`);
    refreshAi();
    scheduleConversationsRefresh();
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function sendMessage(event) {
  event.preventDefault();
  const input = ui.container?.querySelector('#chat-input');
  const button = ui.container?.querySelector('#chat-send');
  const text = String(input?.value || '').trim();
  if (!text || !ui.selectedId) return;
  button.disabled = true;
  try {
    await post(`/api/conversations/${ui.selectedId}/messages`, { text });
    input.value = '';
    await loadMessages(ui.selectedId, { quiet: true });
    scheduleConversationsRefresh();
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    button.disabled = false;
    input?.focus();
  }
}

async function changePause(paused, reason = '') {
  if (!ui.selectedId) return;
  try {
    const route = paused ? 'pause' : 'resume';
    await post(`/api/conversations/${ui.selectedId}/${route}`, paused ? { reason } : {});
    await loadMessages(ui.selectedId, { quiet: true });
    scheduleConversationsRefresh();
    toast(paused ? 'IA pausada nesta conversa.' : 'Conversa devolvida para a IA.');
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function transferConversation(reason) {
  if (!ui.selectedId) return;
  try {
    await post(`/api/conversations/${ui.selectedId}/transfer`, { reason });
    await loadMessages(ui.selectedId, { quiet: true });
    scheduleConversationsRefresh();
    toast('Conversa transferida e equipe avisada.');
  } catch (error) {
    toast(error.message, 'error');
  }
}

function setText(selector, value) {
  const el = ui.container?.querySelector(selector);
  if (el) el.textContent = String(value ?? '');
}

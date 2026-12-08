import { get, post } from './api.js';
import { applyTheme, current, navigate, startClock, storedTheme, toast, escapeHtml } from './ui.js';
import { renderAtendimento } from './screens/atendimento.js';
import { renderPlaceholder } from './screens/dashboard.js';
import { renderSettings } from './screens/settings.js';

const state = { settings: null, stats: null, backups: [] };
let idleMinutes = 30;
let idleTimer = null;
let locked = true;
let socket = null;

const gate = document.getElementById('gate');
const app = document.getElementById('app');
const gateForm = document.getElementById('gate-form');
const gateMessage = document.getElementById('gate-message');
const gateSubmit = document.getElementById('gate-submit');
const pinInput = document.getElementById('pin-input');
const pinConfirmField = document.getElementById('pin-confirm-field');
const pinConfirm = document.getElementById('pin-confirm');
let setupMode = false;

function bindChrome() {
  document.querySelectorAll('.nav-item').forEach((item) => {
    item.addEventListener('click', () => {
      navigate(item.dataset.view);
      renderView(item.dataset.view);
      resetIdle();
    });
  });

  document.getElementById('theme-toggle').addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
    applyTheme(next);
  });

  document.getElementById('lock-btn').addEventListener('click', () => lock());

  startClock();
}

function showGate({ configured }) {
  locked = true;
  setupMode = !configured;
  app.hidden = true;
  gate.hidden = false;
  gateForm.reset();
  document.getElementById('gate-mode').textContent = setupMode ? 'Primeiro acesso: crie o PIN' : 'Painel protegido por PIN';
  gateMessage.textContent = setupMode
    ? 'Defina um PIN de 4 a 6 dígitos para proteger este computador.'
    : 'Informe o PIN para abrir o painel.';
  document.getElementById('pin-label').textContent = setupMode ? 'Novo PIN' : 'PIN';
  pinConfirmField.hidden = !setupMode;
  pinConfirm.required = setupMode;
  gateSubmit.textContent = setupMode ? 'Criar PIN e entrar' : 'Entrar';
  clearTimeout(idleTimer);
  setTimeout(() => pinInput.focus(), 50);
}

async function openPanel() {
  locked = false;
  gate.hidden = true;
  app.hidden = false;
  await loadState();
  connectSocket();
  renderAll();
  resetIdle();
}

/** Socket autenticado pelo cookie de sessao (o servidor recusa sem PIN). */
function connectSocket() {
  if (socket || typeof window.io !== 'function') return;
  socket = window.io({ withCredentials: true });
  socket.on('connect_error', (error) => {
    if (!locked) console.warn('[socket]', error?.message || error);
  });
  socket.on('stats', (stats) => {
    state.stats = stats;
    if (current() === 'atendimento') renderView('atendimento');
  });
  socket.on('conversations:stats', (stats) => {
    state.conversations = stats;
    const target = document.querySelector('[data-view="atendimento"]');
    if (target && current() === 'atendimento') {
      const el = target.querySelector('#stat-waiting');
      if (el) el.textContent = String(stats?.waitingHuman ?? 0);
    }
  });
}

function disconnectSocket() {
  if (socket) {
    socket.disconnect();
    socket = null;
  }
}

async function loadState() {
  const data = await get('/api/state');
  state.settings = data.settings;
  state.stats = data.stats;
  state.backups = data.backups || [];
  idleMinutes = Number(data.settings?.sessionIdleMinutes) || 30;
  document.getElementById('brand-name').textContent = data.settings?.clinicName || 'Clínica Odontológica';
  document.documentElement.dataset.theme = data.settings?.theme === 'light' ? 'light' : storedTheme();
}

function renderAll() {
  renderView(current());
}

function renderView(view) {
  const container = document.querySelector(`.view[data-view="${view}"]`);
  if (!container) return;
  if (view === 'atendimento') {
    renderAtendimento(container, state, { socket });
  } else if (view === 'configuracoes') {
    renderSettings(container, state, { onSaved: () => renderView('configuracoes') });
  } else {
    renderPlaceholder(container, view);
  }
}

function lock(reason = '') {
  if (locked) return;
  locked = true;
  disconnectSocket();
  post('/api/session/logout').catch(() => {});
  const configured = Boolean(state.settings?.pinSet ?? true);
  showGate({ configured });
  if (reason) gateMessage.textContent = reason;
}

function resetIdle() {
  clearTimeout(idleTimer);
  if (locked) return;
  idleTimer = setTimeout(() => lock('Painel bloqueado por inatividade. Informe o PIN.'), idleMinutes * 60 * 1000);
}

gateForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const pin = pinInput.value.trim();
  if (setupMode && pin !== pinConfirm.value.trim()) {
    gateMessage.textContent = 'A confirmação do PIN não confere.';
    return;
  }
  gateSubmit.disabled = true;
  try {
    if (setupMode) {
      const result = await post('/api/session/setup', { pin });
      idleMinutes = result.idleMinutes || idleMinutes;
      await openPanel();
      toast('PIN criado. Painel liberado.');
    } else {
      const result = await post('/api/session/login', { pin });
      idleMinutes = result.idleMinutes || idleMinutes;
      await openPanel();
    }
  } catch (error) {
    gateMessage.textContent = error.message;
    pinInput.value = '';
    pinInput.focus();
  } finally {
    gateSubmit.disabled = false;
  }
});

['mousemove', 'keydown', 'click', 'touchstart'].forEach((eventName) => {
  document.addEventListener(eventName, resetIdle, { passive: true });
});

bindChrome();
applyTheme(storedTheme());

const view = location.hash.replace('#', '');
if (['atendimento', 'agenda', 'pacientes', 'prontuario', 'relatorios', 'configuracoes'].includes(view)) {
  navigate(view);
} else {
  navigate('atendimento');
}

get('/api/session')
  .then((session) => {
    if (session.authenticated) return openPanel();
    showGate(session);
  })
  .catch(() => {
    showGate({ configured: true });
    gateMessage.textContent = 'Não foi possível falar com o servidor local. Verifique se o sistema está aberto.';
  });

// Resposta 401 em qualquer chamada volta para o PIN.
const originalFetch = window.fetch;
window.fetch = async (...args) => {
  const response = await originalFetch(...args);
  if (response.status === 401 && String(args[0]).startsWith('/api/') && !locked) {
    lock('Sessão expirada. Informe o PIN.');
  }
  return response;
};

window.addEventListener('hashchange', () => {
  const next = location.hash.replace('#', '');
  if (next) {
    navigate(next);
    renderView(next);
  }
});

export { escapeHtml };

const TITLES = {
  atendimento: ['Atendimento', 'Visão geral da clínica'],
  agenda: ['Agenda', 'Consultas por dia, dentista e cadeira'],
  pacientes: ['Pacientes', 'Fichas e vínculo com o WhatsApp'],
  prontuario: ['Prontuário', 'Evolução e odontograma'],
  relatorios: ['Relatórios', 'Indicadores da clínica'],
  configuracoes: ['Configurações', 'Clínica, PIN, backup e auditoria'],
};

let toastTimer = null;
let currentView = 'atendimento';

export function applyTheme(theme) {
  document.documentElement.dataset.theme = theme === 'light' ? 'light' : 'dark';
  localStorage.setItem('so_theme', theme === 'light' ? 'light' : 'dark');
}

export function storedTheme() {
  return localStorage.getItem('so_theme') === 'light' ? 'light' : 'dark';
}

export function toast(message, type = 'ok') {
  const el = document.getElementById('toast');
  el.textContent = message;
  el.classList.toggle('error', type === 'error');
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.hidden = true;
  }, 4000);
}

export function navigate(view) {
  if (!TITLES[view]) return;
  currentView = view;
  document.querySelectorAll('.nav-item').forEach((item) => {
    item.classList.toggle('active', item.dataset.view === view);
  });
  document.querySelectorAll('.view').forEach((section) => {
    section.classList.toggle('active', section.dataset.view === view);
  });
  const [title, subtitle] = TITLES[view];
  document.getElementById('page-title').textContent = title;
  document.getElementById('page-subtitle').textContent = subtitle;
  location.hash = view;
}

export function current() {
  return currentView;
}

export function startClock() {
  const el = document.getElementById('clock');
  const render = () => {
    const now = new Date();
    el.textContent = now.toLocaleDateString('pt-BR') + ' ' + now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  };
  render();
  setInterval(render, 30000);
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function formatDateTime(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
}

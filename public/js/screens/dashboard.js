const PLACEHOLDERS = {
  agenda: {
    title: 'Agenda completa na fase 3',
    text: 'Aqui vão ficar a agenda por dia e semana, por dentista e cadeira, com bloqueio de horário e remarcação.',
  },
  pacientes: {
    title: 'Fichas de pacientes na fase 3',
    text: 'Cadastro completo, validações, vínculo automático com o WhatsApp e histórico de consultas.',
  },
  prontuario: {
    title: 'Prontuário odontológico na fase 4',
    text: 'Evolução por sessão, odontograma de 32 dentes, anexos e impressão do prontuário.',
  },
  relatorios: {
    title: 'Relatórios na fase 6',
    text: 'Atendimentos, ocupação da agenda, faltas, conversão de conversas e exportação em CSV.',
  },
};

export function renderDashboard(container, state) {
  const stats = state.stats || {};
  container.innerHTML = `
    <div class="grid cols-4">
      ${statCard('Pacientes', stats.patients ?? 0)}
      ${statCard('Consultas hoje', stats.appointmentsToday ?? 0)}
      ${statCard('Lista de espera', stats.waitlist ?? 0)}
      ${statCard('Recalls pendentes', stats.recalls ?? 0)}
    </div>

    <div class="card" style="margin-top:16px">
      <h2>Atendimento no WhatsApp <span class="tag">Fase 2</span></h2>
      <p class="hint" style="margin-top:6px">
        A conexão por QR Code, a IA com function calling e a transferência para humano entram na fase 2.
        Nesta fase o painel já está protegido por PIN, com dados persistidos e backup automático.
      </p>
    </div>

    <div class="card">
      <h2>Próximo passo</h2>
      <p class="hint" style="margin-top:6px">
        Cadastre os dados da clínica em Configurações. O backup automático roda uma vez por dia e mantém os últimos
        ${escape(state.settings?.backupKeepDays ?? 7)} dias.
      </p>
    </div>
  `;
}

export function renderPlaceholder(container, view) {
  const info = PLACEHOLDERS[view];
  if (!info) return;
  container.innerHTML = `
    <div class="card placeholder">
      <svg class="icon" viewBox="0 0 24 24"><path d="M12 8v5l3 2"/><circle cx="12" cy="12" r="9"/></svg>
      <strong>${info.title}</strong>
      <p style="max-width:460px">${info.text}</p>
    </div>
  `;
}

function statCard(label, value) {
  return `<div class="stat"><div class="stat-label">${label}</div><div class="stat-value">${escape(value)}</div></div>`;
}

function escape(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

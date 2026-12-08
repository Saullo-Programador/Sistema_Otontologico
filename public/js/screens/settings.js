import { get, post, put } from '../api.js';
import { escapeHtml, formatDateTime, toast } from '../ui.js';

export function renderSettings(container, state, { onSaved } = {}) {
  const s = state.settings || {};
  container.innerHTML = `
    <div class="card">
      <h2>Dados da clínica</h2>
      <p class="hint" style="margin-bottom:14px">Aparecem no painel, no prontuário e nas mensagens.</p>
      <div class="form-row">
        <label class="field"><span>Nome da clínica</span><input name="clinicName" maxlength="120" value="${escapeHtml(s.clinicName)}" /></label>
        <label class="field"><span>Telefone</span><input name="clinicPhone" maxlength="30" value="${escapeHtml(s.clinicPhone)}" /></label>
        <label class="field"><span>Endereço</span><input name="clinicAddress" maxlength="300" value="${escapeHtml(s.clinicAddress)}" /></label>
        <label class="field"><span>CNPJ / CPF</span><input name="clinicDocument" maxlength="30" value="${escapeHtml(s.clinicDocument)}" /></label>
        <label class="field"><span>Telefone para avisos</span><input name="notifyPhone" maxlength="30" value="${escapeHtml(s.notifyPhone)}" /></label>
      </div>

      <h2 style="margin-top:8px">Agenda e lembretes</h2>
      <div class="form-row three">
        <label class="field"><span>Duração padrão (min)</span><input name="defaultDurationMin" type="number" min="5" max="480" value="${s.defaultDurationMin ?? 30}" /></label>
        <label class="field"><span>Intervalo da agenda (min)</span><input name="slotIntervalMin" type="number" min="5" max="240" value="${s.slotIntervalMin ?? 30}" /></label>
        <label class="field"><span>Dias para recall</span><input name="recallDays" type="number" min="7" max="3650" value="${s.recallDays ?? 180}" /></label>
      </div>
      <div class="form-row three">
        <label class="field"><span>Lembretes antes da consulta (horas, separados por vírgula)</span><input name="reminderHours" value="${escapeHtml((s.reminderHours || [24, 2]).join(', '))}" /></label>
        <label class="field"><span>Hora do backup diário</span><input name="backupHour" type="number" min="0" max="23" value="${s.backupHour ?? 3}" /></label>
        <label class="field"><span>Manter backups (dias)</span><input name="backupKeepDays" type="number" min="1" max="90" value="${s.backupKeepDays ?? 7}" /></label>
      </div>

      <h2 style="margin-top:8px">Painel</h2>
      <div class="form-row three">
        <label class="field"><span>Tema</span>
          <select name="theme">
            <option value="dark" ${s.theme !== 'light' ? 'selected' : ''}>Escuro</option>
            <option value="light" ${s.theme === 'light' ? 'selected' : ''}>Claro</option>
          </select>
        </label>
        <label class="field"><span>Bloquear por inatividade (min)</span><input name="sessionIdleMinutes" type="number" min="1" max="720" value="${s.sessionIdleMinutes ?? 30}" /></label>
      </div>

      <div class="form-actions">
        <button type="button" class="btn primary" id="settings-save">Salvar configurações</button>
        <span class="hint" id="settings-saved"></span>
      </div>
    </div>

    <div class="card" id="ai-settings">
      <h2>Inteligência artificial</h2>
      <p class="hint" style="margin-bottom:14px">
        A IA atende o WhatsApp, consulta a agenda e marca consultas de verdade. Groq é o provedor principal e o Gemini
        entra como reserva automática. Sem chave configurada, a IA fica desligada e as mensagens vão para a fila.
      </p>
      <div class="form-row three">
        <label class="field checkbox"><span><input name="aiEnabled" type="checkbox" ${s.aiEnabled !== false ? 'checked' : ''} /> Responder automaticamente pelo WhatsApp</span></label>
        <label class="field"><span>Provedor principal</span>
          <select name="aiProvider">
            <option value="groq" ${s.aiProvider !== 'gemini' ? 'selected' : ''}>Groq</option>
            <option value="gemini" ${s.aiProvider === 'gemini' ? 'selected' : ''}>Gemini</option>
          </select>
        </label>
        <label class="field checkbox"><span><input name="replyGroups" type="checkbox" ${s.replyGroups ? 'checked' : ''} /> Responder também em grupos</span></label>
      </div>
      <div class="form-row three">
        <label class="field"><span>Chave da Groq ${s.groqApiKeySet ? '(salva)' : ''}</span>
          <input name="groqApiKey" type="password" autocomplete="off" placeholder="${s.groqApiKeySet ? 'Deixe vazio para manter a chave salva' : 'gsk_...'}" />
        </label>
        <label class="field"><span>Modelo Groq</span><input name="groqModel" maxlength="80" value="${escapeHtml(s.groqModel || 'openai/gpt-oss-120b')}" /></label>
        <label class="field checkbox"><span><input name="clearGroq" type="checkbox" /> Remover chave da Groq</span></label>
      </div>
      <div class="form-row three">
        <label class="field"><span>Chave do Gemini ${s.geminiApiKeySet ? '(salva)' : ''}</span>
          <input name="geminiApiKey" type="password" autocomplete="off" placeholder="${s.geminiApiKeySet ? 'Deixe vazio para manter a chave salva' : 'AIza...'}" />
        </label>
        <label class="field"><span>Modelo Gemini</span><input name="geminiModel" maxlength="80" value="${escapeHtml(s.geminiModel || 'gemini-flash-lite-latest')}" /></label>
        <label class="field checkbox"><span><input name="clearGemini" type="checkbox" /> Remover chave do Gemini</span></label>
      </div>
      <label class="field"><span>Persona / instruções extras da IA</span>
        <textarea name="aiPersona" rows="3" maxlength="4000">${escapeHtml(s.aiPersona)}</textarea>
      </label>
      <label class="field"><span>Informações da clínica para a IA (endereço, convênios, formas de pagamento)</span>
        <textarea name="clinicInfo" rows="3" maxlength="4000">${escapeHtml(s.clinicInfo)}</textarea>
      </label>
      <label class="field"><span>Mensagem padrão ao transferir para humano</span>
        <textarea name="transferMessage" rows="2" maxlength="1000">${escapeHtml(s.transferMessage || '')}</textarea>
      </label>
    </div>

    <div class="card">
      <h2>Backup</h2>
      <p class="hint" style="margin-bottom:14px">Cópia do banco em <code>data/backups/</code>. O backup diário roda sozinho e a rotação mantém ${s.backupKeepDays ?? 7} dias.</p>
      <div class="form-actions">
        <button type="button" class="btn" id="backup-now">Backup agora</button>
        <span class="hint" id="backup-status"></span>
      </div>
      <div id="backup-list" style="margin-top:14px"></div>
    </div>

    <div class="card">
      <h2>PIN do painel</h2>
      <p class="hint" style="margin-bottom:14px">O PIN protege esta máquina. Não existe cadastro de usuários.</p>
      <form id="pin-form">
        <div class="form-row three">
          <label class="field"><span>PIN atual</span><input name="currentPin" type="password" inputmode="numeric" maxlength="6" /></label>
          <label class="field"><span>Novo PIN</span><input name="newPin" type="password" inputmode="numeric" maxlength="6" /></label>
          <label class="field"><span>Confirme o novo PIN</span><input name="confirmPin" type="password" inputmode="numeric" maxlength="6" /></label>
        </div>
        <div class="form-actions"><button type="submit" class="btn">Trocar PIN</button></div>
      </form>
    </div>

    <div class="card">
      <h2>Auditoria</h2>
      <p class="hint" style="margin-bottom:10px">Últimas ações do painel e do sistema.</p>
      <div id="audit-list"><p class="empty">Carregando…</p></div>
    </div>
  `;

  renderBackups(container, state.backups || []);
  wireSettings(container, state, onSaved);
  wireBackup(container);
  wirePin(container);
  loadAudit(container);
}

function wireSettings(container, state, onSaved) {
  const button = container.querySelector('#settings-save');
  const note = container.querySelector('#settings-saved');
  button.addEventListener('click', async () => {
    button.disabled = true;
    note.textContent = '';
    try {
      const payload = {};
      const fields = [
        'clinicName', 'clinicPhone', 'clinicAddress', 'clinicDocument', 'notifyPhone',
        'defaultDurationMin', 'slotIntervalMin', 'recallDays', 'backupHour', 'backupKeepDays',
        'theme', 'sessionIdleMinutes',
        'aiProvider', 'groqModel', 'geminiModel', 'aiPersona', 'clinicInfo', 'transferMessage',
      ];
      for (const name of fields) {
        const input = container.querySelector(`[name="${name}"]`);
        if (input) payload[name] = input.value;
      }
      for (const [name, key] of [
        ['aiEnabled', 'aiEnabled'],
        ['replyGroups', 'replyGroups'],
      ]) {
        const input = container.querySelector(`[name="${name}"]`);
        if (input) payload[key] = input.checked;
      }
      for (const [clear, key] of [
        ['clearGroq', 'groqApiKey'],
        ['clearGemini', 'geminiApiKey'],
      ]) {
        const clearBox = container.querySelector(`[name="${clear}"]`);
        const keyInput = container.querySelector(`[name="${key}"]`);
        if (clearBox?.checked) payload[key] = '__clear__';
        else if (keyInput?.value.trim()) payload[key] = keyInput.value.trim();
      }
      const reminder = container.querySelector('[name="reminderHours"]').value;
      payload.reminderHours = reminder.split(/[,;\s]+/).map(Number).filter((n) => n > 0);

      const result = await put('/api/settings', payload);
      state.settings = result.settings;
      document.documentElement.dataset.theme = result.settings.theme === 'light' ? 'light' : 'dark';
      localStorage.setItem('so_theme', result.settings.theme === 'light' ? 'light' : 'dark');
      note.textContent = 'Salvo.';
      toast('Configurações salvas.');
      onSaved?.();
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      button.disabled = false;
    }
  });
}

function wireBackup(container) {
  const button = container.querySelector('#backup-now');
  const status = container.querySelector('#backup-status');
  button.addEventListener('click', async () => {
    button.disabled = true;
    status.textContent = 'Gerando backup…';
    try {
      const result = await post('/api/backup');
      status.textContent = `Backup criado: ${result.backup.file}`;
      toast('Backup criado.');
      const list = await get('/api/backups');
      renderBackups(container, list.backups);
    } catch (error) {
      status.textContent = '';
      toast(error.message, 'error');
    } finally {
      button.disabled = false;
    }
  });
}

function wirePin(container) {
  const form = container.querySelector('#pin-form');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const currentPin = String(data.get('currentPin') || '');
    const newPin = String(data.get('newPin') || '');
    const confirmPin = String(data.get('confirmPin') || '');
    if (newPin !== confirmPin) {
      toast('A confirmação do novo PIN não confere.', 'error');
      return;
    }
    try {
      await post('/api/session/pin', { currentPin, newPin });
      form.reset();
      toast('PIN alterado. O painel continua aberto nesta sessão.');
    } catch (error) {
      toast(error.message, 'error');
    }
  });
}

function renderBackups(container, backups) {
  const target = container.querySelector('#backup-list');
  if (!target) return;
  if (!backups.length) {
    target.innerHTML = '<p class="empty">Nenhum backup ainda. O primeiro roda no horário configurado ou pelo botão acima.</p>';
    return;
  }
  target.innerHTML = `
    <table class="table">
      <thead><tr><th>Arquivo</th><th>Tipo</th><th>Tamanho</th><th>Data</th></tr></thead>
      <tbody>
        ${backups
          .map(
            (backup) => `<tr>
              <td>${escapeHtml(backup.file)}</td>
              <td>${backup.kind === 'manual' ? 'Manual' : 'Automático'}</td>
              <td>${(Number(backup.size) / 1024).toFixed(1)} KB</td>
              <td>${formatDateTime(backup.createdAt)}</td>
            </tr>`,
          )
          .join('')}
      </tbody>
    </table>
  `;
}

async function loadAudit(container) {
  const target = container.querySelector('#audit-list');
  try {
    const { entries } = await get('/api/audit?limit=50');
    if (!entries.length) {
      target.innerHTML = '<p class="empty">Nenhuma ação registrada ainda.</p>';
      return;
    }
    target.innerHTML = `
      <table class="table">
        <thead><tr><th>Quando</th><th>Ação</th><th>Origem</th><th>Detalhe</th></tr></thead>
        <tbody>
          ${entries
            .map(
              (entry) => `<tr>
                <td>${formatDateTime(entry.createdAt)}</td>
                <td>${escapeHtml(entry.action)}</td>
                <td>${escapeHtml(entry.actor)}</td>
                <td>${escapeHtml(entry.details || '')}</td>
              </tr>`,
            )
            .join('')}
        </tbody>
      </table>
    `;
  } catch (error) {
    target.innerHTML = `<p class="empty">${escapeHtml(error.message)}</p>`;
  }
}

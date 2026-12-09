import { CommonModule } from '@angular/common';
import { Component, EventEmitter, OnInit, Output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../services/api.service';
import { AppStateService } from '../../services/app-state.service';

@Component({
  selector: 'app-settings',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
  <div class="card">
    <h2>Dados da clínica</h2>
    <p class="hint" style="margin-bottom:14px">Aparecem no painel, no prontuário e nas mensagens.</p>
    <div class="form-row">
      <label class="field"><span>Nome da clínica</span><input name="clinicName" maxlength="120" [(ngModel)]="form.clinicName" /></label>
      <label class="field"><span>Telefone</span><input name="clinicPhone" maxlength="30" [(ngModel)]="form.clinicPhone" /></label>
      <label class="field"><span>Endereço</span><input name="clinicAddress" maxlength="300" [(ngModel)]="form.clinicAddress" /></label>
      <label class="field"><span>CNPJ / CPF</span><input name="clinicDocument" maxlength="30" [(ngModel)]="form.clinicDocument" /></label>
      <label class="field"><span>Telefone para avisos</span><input name="notifyPhone" maxlength="30" [(ngModel)]="form.notifyPhone" /></label>
    </div>

    <h2 style="margin-top:8px">Agenda e lembretes</h2>
    <div class="form-row three">
      <label class="field"><span>Duração padrão (min)</span><input name="defaultDurationMin" type="number" min="5" max="480" [(ngModel)]="form.defaultDurationMin" /></label>
      <label class="field"><span>Intervalo da agenda (min)</span><input name="slotIntervalMin" type="number" min="5" max="240" [(ngModel)]="form.slotIntervalMin" /></label>
      <label class="field"><span>Dias para recall</span><input name="recallDays" type="number" min="7" max="3650" [(ngModel)]="form.recallDays" /></label>
    </div>
    <div class="form-row three">
      <label class="field"><span>Lembretes antes da consulta (horas, separados por vírgula)</span><input name="reminderHours" [(ngModel)]="form.reminderHoursText" /></label>
      <label class="field"><span>Hora do backup diário</span><input name="backupHour" type="number" min="0" max="23" [(ngModel)]="form.backupHour" /></label>
      <label class="field"><span>Manter backups (dias)</span><input name="backupKeepDays" type="number" min="1" max="90" [(ngModel)]="form.backupKeepDays" /></label>
    </div>

    <h2 style="margin-top:8px">Painel</h2>
    <div class="form-row three">
      <label class="field"><span>Tema</span>
        <select name="theme" [(ngModel)]="form.theme">
          <option value="dark">Escuro</option>
          <option value="light">Claro</option>
        </select>
      </label>
      <label class="field"><span>Bloquear por inatividade (min)</span><input name="sessionIdleMinutes" type="number" min="1" max="720" [(ngModel)]="form.sessionIdleMinutes" /></label>
    </div>

    <div class="form-actions">
      <button type="button" class="btn primary" (click)="save()" [disabled]="saving">Salvar configurações</button>
      <span class="hint">{{ savedNote }}</span>
    </div>
  </div>

  <div class="card" id="ai-settings">
    <h2>Inteligência artificial</h2>
    <p class="hint" style="margin-bottom:14px">
      A IA atende o WhatsApp, consulta a agenda e marca consultas de verdade. Groq é o provedor principal e o Gemini
      entra como reserva automática. Sem chave configurada, a IA fica desligada e as mensagens vão para a fila.
    </p>
    <div class="form-row three">
      <label class="field checkbox"><span><input name="aiEnabled" type="checkbox" [(ngModel)]="form.aiEnabled" /> Responder automaticamente pelo WhatsApp</span></label>
      <label class="field"><span>Provedor principal</span>
        <select name="aiProvider" [(ngModel)]="form.aiProvider">
          <option value="groq">Groq</option>
          <option value="gemini">Gemini</option>
        </select>
      </label>
      <label class="field checkbox"><span><input name="replyGroups" type="checkbox" [(ngModel)]="form.replyGroups" /> Responder também em grupos</span></label>
    </div>
    <div class="form-row three">
      <label class="field"><span>Chave da Groq {{ s.groqApiKeySet ? '(salva)' : '' }}</span>
        <input name="groqApiKey" type="password" autocomplete="off" [placeholder]="s.groqApiKeySet ? 'Deixe vazio para manter a chave salva' : 'gsk_...'" [(ngModel)]="form.groqApiKey" />
      </label>
      <label class="field"><span>Modelo Groq</span><input name="groqModel" maxlength="80" [(ngModel)]="form.groqModel" /></label>
      <label class="field checkbox"><span><input name="clearGroq" type="checkbox" [(ngModel)]="form.clearGroq" /> Remover chave da Groq</span></label>
    </div>
    <div class="form-row three">
      <label class="field"><span>Chave do Gemini {{ s.geminiApiKeySet ? '(salva)' : '' }}</span>
        <input name="geminiApiKey" type="password" autocomplete="off" [placeholder]="s.geminiApiKeySet ? 'Deixe vazio para manter a chave salva' : 'AIza...'" [(ngModel)]="form.geminiApiKey" />
      </label>
      <label class="field"><span>Modelo Gemini</span><input name="geminiModel" maxlength="80" [(ngModel)]="form.geminiModel" /></label>
      <label class="field checkbox"><span><input name="clearGemini" type="checkbox" [(ngModel)]="form.clearGemini" /> Remover chave do Gemini</span></label>
    </div>
    <label class="field"><span>Persona / instruções extras da IA</span>
      <textarea name="aiPersona" rows="3" maxlength="4000" [(ngModel)]="form.aiPersona"></textarea>
    </label>
    <label class="field"><span>Informações da clínica para a IA (endereço, convênios, formas de pagamento)</span>
      <textarea name="clinicInfo" rows="3" maxlength="4000" [(ngModel)]="form.clinicInfo"></textarea>
    </label>
    <label class="field"><span>Mensagem padrão ao transferir para humano</span>
      <textarea name="transferMessage" rows="2" maxlength="1000" [(ngModel)]="form.transferMessage"></textarea>
    </label>
  </div>

  <div class="card">
    <h2>Backup</h2>
    <p class="hint" style="margin-bottom:14px">Cópia do banco em <code>data/backups/</code>. O backup diário roda sozinho e a rotação mantém {{ s.backupKeepDays ?? 7 }} dias. Restaurar substitui o banco atual: um backup de segurança é criado antes.</p>
    <div class="form-actions">
      <button type="button" class="btn" (click)="runBackup()" [disabled]="backupBusy">Backup agora</button>
      <span class="hint">{{ backupStatus }}</span>
    </div>
    <div style="margin-top:14px">
      <p class="empty" *ngIf="!backups.length">Nenhum backup ainda. O primeiro roda no horário configurado ou pelo botão acima.</p>
      <table class="table" *ngIf="backups.length">
        <thead><tr><th>Arquivo</th><th>Tipo</th><th>Tamanho</th><th>Data</th><th></th></tr></thead>
        <tbody>
          <tr *ngFor="let b of backups">
            <td>{{ b.file }}</td>
            <td>{{ backupKind(b.kind) }}</td>
            <td>{{ (Number(b.size) / 1024).toFixed(1) }} KB</td>
            <td>{{ fmtDate(b.createdAt) }}</td>
            <td class="table-actions">
              <button type="button" class="btn" [disabled]="backupBusy" (click)="restoreBackup(b)">Restaurar</button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>

  <div class="card">
    <h2>PIN do painel</h2>
    <p class="hint" style="margin-bottom:14px">O PIN protege esta máquina. Não existe cadastro de usuários.</p>
    <form (ngSubmit)="changePin()">
      <div class="form-row three">
        <label class="field"><span>PIN atual</span><input name="currentPin" type="password" inputmode="numeric" maxlength="6" [(ngModel)]="pinForm.currentPin" /></label>
        <label class="field"><span>Novo PIN</span><input name="newPin" type="password" inputmode="numeric" maxlength="6" [(ngModel)]="pinForm.newPin" /></label>
        <label class="field"><span>Confirme o novo PIN</span><input name="confirmPin" type="password" inputmode="numeric" maxlength="6" [(ngModel)]="pinForm.confirmPin" /></label>
      </div>
      <div class="form-actions"><button type="submit" class="btn">Trocar PIN</button></div>
    </form>
  </div>

  <div class="card">
    <h2>Auditoria</h2>
    <p class="hint" style="margin-bottom:10px">Últimas ações do painel e do sistema.</p>
    <p class="empty" *ngIf="auditLoading">Carregando…</p>
    <p class="empty" *ngIf="!auditLoading && !auditEntries.length">Nenhuma ação registrada ainda.</p>
    <table class="table" *ngIf="!auditLoading && auditEntries.length">
      <thead><tr><th>Quando</th><th>Ação</th><th>Origem</th><th>Detalhe</th></tr></thead>
      <tbody>
        <tr *ngFor="let e of auditEntries">
          <td>{{ fmtDate(e.createdAt) }}</td>
          <td>{{ e.action }}</td>
          <td>{{ e.actor }}</td>
          <td>{{ e.details || '' }}</td>
        </tr>
      </tbody>
    </table>
  </div>
  `,
})
export class SettingsComponent implements OnInit {
  @Output() saved = new EventEmitter<void>();
  s: any = {};
  form: any = {};
  backups: any[] = [];
  auditEntries: any[] = [];
  auditLoading = true;
  saving = false;
  savedNote = '';
  backupBusy = false;
  backupStatus = '';
  pinForm = { currentPin: '', newPin: '', confirmPin: '' };
  Number = Number;

  constructor(private api: ApiService, private state: AppStateService) {}

  ngOnInit(): void {
    this.s = this.state.settings || {};
    this.backups = [...(this.state.backups || [])];
    this.form = {
      clinicName: this.s.clinicName || '',
      clinicPhone: this.s.clinicPhone || '',
      clinicAddress: this.s.clinicAddress || '',
      clinicDocument: this.s.clinicDocument || '',
      notifyPhone: this.s.notifyPhone || '',
      defaultDurationMin: this.s.defaultDurationMin ?? 30,
      slotIntervalMin: this.s.slotIntervalMin ?? 30,
      recallDays: this.s.recallDays ?? 180,
      reminderHoursText: (this.s.reminderHours || [24, 2]).join(', '),
      backupHour: this.s.backupHour ?? 3,
      backupKeepDays: this.s.backupKeepDays ?? 7,
      theme: this.s.theme === 'light' ? 'light' : 'dark',
      sessionIdleMinutes: this.s.sessionIdleMinutes ?? 30,
      aiEnabled: this.s.aiEnabled !== false,
      aiProvider: this.s.aiProvider === 'gemini' ? 'gemini' : 'groq',
      replyGroups: !!this.s.replyGroups,
      groqApiKey: '',
      groqModel: this.s.groqModel || 'openai/gpt-oss-120b',
      clearGroq: false,
      geminiApiKey: '',
      geminiModel: this.s.geminiModel || 'gemini-flash-lite-latest',
      clearGemini: false,
      aiPersona: this.s.aiPersona || '',
      clinicInfo: this.s.clinicInfo || '',
      transferMessage: this.s.transferMessage || '',
    };
    this.loadAudit();
  }

  fmtDate(iso: string): string {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
  }

  async save(): Promise<void> {
    this.saving = true;
    this.savedNote = '';
    try {
      const payload: any = {
        clinicName: this.form.clinicName,
        clinicPhone: this.form.clinicPhone,
        clinicAddress: this.form.clinicAddress,
        clinicDocument: this.form.clinicDocument,
        notifyPhone: this.form.notifyPhone,
        defaultDurationMin: this.form.defaultDurationMin,
        slotIntervalMin: this.form.slotIntervalMin,
        recallDays: this.form.recallDays,
        backupHour: this.form.backupHour,
        backupKeepDays: this.form.backupKeepDays,
        theme: this.form.theme,
        sessionIdleMinutes: this.form.sessionIdleMinutes,
        aiProvider: this.form.aiProvider,
        groqModel: this.form.groqModel,
        geminiModel: this.form.geminiModel,
        aiPersona: this.form.aiPersona,
        clinicInfo: this.form.clinicInfo,
        transferMessage: this.form.transferMessage,
        aiEnabled: this.form.aiEnabled,
        replyGroups: this.form.replyGroups,
        reminderHours: String(this.form.reminderHoursText)
          .split(/[,;\s]+/)
          .map(Number)
          .filter((n) => n > 0),
      };
      if (this.form.clearGroq) payload.groqApiKey = '__clear__';
      else if (String(this.form.groqApiKey).trim()) payload.groqApiKey = String(this.form.groqApiKey).trim();
      if (this.form.clearGemini) payload.geminiApiKey = '__clear__';
      else if (String(this.form.geminiApiKey).trim()) payload.geminiApiKey = String(this.form.geminiApiKey).trim();

      const result = await this.api.put<any>('/api/settings', payload);
      this.state.settings = result.settings;
      this.s = result.settings;
      document.documentElement.dataset.theme = result.settings.theme === 'light' ? 'light' : 'dark';
      localStorage.setItem('so_theme', result.settings.theme === 'light' ? 'light' : 'dark');
      this.savedNote = 'Salvo.';
      this.showToast('Configurações salvas.');
      this.saved.emit();
    } catch (error: any) {
      this.showToast(error.message, 'error');
    } finally {
      this.saving = false;
    }
  }

  async runBackup(): Promise<void> {
    this.backupBusy = true;
    this.backupStatus = 'Gerando backup…';
    try {
      const result = await this.api.post<any>('/api/backup');
      this.backupStatus = `Backup criado: ${result.backup.file}`;
      this.showToast('Backup criado.');
      const list = await this.api.get<any>('/api/backups');
      this.backups = list.backups || [];
    } catch (error: any) {
      this.backupStatus = '';
      this.showToast(error.message, 'error');
    } finally {
      this.backupBusy = false;
    }
  }

  backupKind(kind: string): string {
    if (kind === 'manual') return 'Manual';
    if (kind === 'pre-restauracao') return 'Pré-restauração';
    return 'Automático';
  }

  async restoreBackup(backup: any): Promise<void> {
    const confirmed = window.confirm(
      `Restaurar o banco a partir de ${backup.file}?\n\n` +
        'O estado atual será substituído. Um backup de segurança é criado antes da restauração.',
    );
    if (!confirmed) return;
    this.backupBusy = true;
    this.backupStatus = 'Restaurando…';
    try {
      const result = await this.api.post<any>('/api/backup/restore', { file: backup.file });
      this.backupStatus = `Banco restaurado de ${result.restored.file}. Backup de segurança: ${result.restored.safetyBackup}.`;
      const list = await this.api.get<any>('/api/backups');
      this.backups = list.backups || [];
      // Recarrega o painel para todas as telas usarem o banco restaurado.
      window.setTimeout(() => window.location.reload(), 800);
    } catch (error: any) {
      this.backupStatus = '';
      this.showToast(error.message, 'error');
    } finally {
      this.backupBusy = false;
    }
  }

  async changePin(): Promise<void> {
    if (this.pinForm.newPin !== this.pinForm.confirmPin) {
      this.showToast('A confirmação do novo PIN não confere.', 'error');
      return;
    }
    try {
      await this.api.post('/api/session/pin', { currentPin: this.pinForm.currentPin, newPin: this.pinForm.newPin });
      this.pinForm = { currentPin: '', newPin: '', confirmPin: '' };
      this.showToast('PIN alterado. O painel continua aberto nesta sessão.');
    } catch (error: any) {
      this.showToast(error.message, 'error');
    }
  }

  async loadAudit(): Promise<void> {
    this.auditLoading = true;
    try {
      const { entries } = await this.api.get<any>('/api/audit?limit=50');
      this.auditEntries = entries || [];
    } catch {
      this.auditEntries = [];
    } finally {
      this.auditLoading = false;
    }
  }

  private showToast(message: string, type: 'ok' | 'error' = 'ok'): void {
    // simple local toast via DOM to avoid extra service; AppComponent has one too
    const el = document.querySelector('.toast') as HTMLElement | null;
    if (!el) return;
    el.textContent = message;
    el.classList.toggle('error', type === 'error');
    el.hidden = false;
    setTimeout(() => { el.hidden = true; }, 4000);
  }
}

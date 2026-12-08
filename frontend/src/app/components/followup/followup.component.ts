import { CommonModule } from '@angular/common';
import { Component, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../services/api.service';

type Tab = 'reminders' | 'waitlist' | 'recalls';

const WAITLIST_LABEL: Record<string, string> = {
  aguardando: 'Aguardando',
  ofertado: 'Ofertado',
  aceito: 'Aceito',
  recusado: 'Recusado',
  expirado: 'Expirado',
};

const RECALL_LABEL: Record<string, string> = {
  pendente: 'Pendente',
  contatado: 'Contatado',
  agendado: 'Agendado',
  ignorado: 'Ignorado',
};

@Component({
  selector: 'app-followup',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="card">
      <div class="toolbar">
        <div>
          <h2>Lembretes e relacionamento</h2>
          <p class="hint">Lembretes de consulta, lista de espera e recall de retorno.</p>
        </div>
        <div class="tabs">
          <button class="slot" type="button" [class.active]="tab === 'reminders'" (click)="setTab('reminders')">
            Lembretes
          </button>
          <button class="slot" type="button" [class.active]="tab === 'waitlist'" (click)="setTab('waitlist')">
            Lista de espera
          </button>
          <button class="slot" type="button" [class.active]="tab === 'recalls'" (click)="setTab('recalls')">
            Recall
          </button>
        </div>
      </div>
    </div>

    <!-- Lembretes -->
    <div class="card section-gap" *ngIf="tab === 'reminders'">
      <div class="toolbar">
        <div>
          <h3>Lembretes de consulta</h3>
          <p class="hint">
            Consultas nas próximas {{ remindersAll ? '48' : '24' }} horas.
            {{ remindersAll ? 'Mostrando também os já enviados.' : 'Somente lembretes devidos.' }}
          </p>
        </div>
        <div class="toolbar-actions">
          <label class="check-item">
            <input type="checkbox" [(ngModel)]="remindersAll" (ngModelChange)="loadReminders()" />
            Incluir já enviados
          </label>
          <button class="btn" type="button" (click)="loadReminders()">Atualizar</button>
        </div>
      </div>

      <p class="empty" *ngIf="remindersLoading">Carregando lembretes...</p>
      <p class="empty" *ngIf="!remindersLoading && !reminders.length">
        Nenhum lembrete pendente nas próximas horas.
      </p>

      <table class="table" *ngIf="!remindersLoading && reminders.length">
        <thead>
          <tr>
            <th>Paciente</th>
            <th>Consulta</th>
            <th>Faltam</th>
            <th>Lembrete</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          <tr *ngFor="let r of reminders">
            <td>
              <strong>{{ r.patientName }}</strong>
              <div class="hint">{{ r.patientPhone }}</div>
            </td>
            <td>{{ fmt(r.start) }}</td>
            <td>{{ r.hoursUntil }}h</td>
            <td>
              <span class="tag" [class.ok]="!r.due" [class.info]="r.due">
                {{ r.due ? (r.nextHours + 'h') : 'Enviado' }}
              </span>
            </td>
            <td class="table-actions">
              <button class="btn primary" type="button" *ngIf="r.due" [disabled]="sendingId === r.id" (click)="sendReminder(r)">
                {{ sendingId === r.id ? 'Enviando...' : 'Enviar' }}
              </button>
              <span class="hint" *ngIf="!r.due">Já enviado</span>
            </td>
          </tr>
        </tbody>
      </table>

      <p class="hint section-gap">
        O envio automático acontece a cada 5 minutos quando o WhatsApp está conectado.
      </p>
    </div>

    <!-- Lista de espera -->
    <div class="card section-gap" *ngIf="tab === 'waitlist'">
      <div class="toolbar">
        <div>
          <h3>Lista de espera</h3>
          <p class="hint">Pacientes aguardando encaixe. A oferta pode ser enviada pelo WhatsApp.</p>
        </div>
        <button class="btn" type="button" (click)="loadWaitlist()">Atualizar</button>
      </div>

      <form class="section-gap" (ngSubmit)="addWaitlist()">
        <div class="form-row">
          <label class="field">
            <span>Paciente *</span>
            <select name="waitlistPatient" [(ngModel)]="waitlistForm.patientId" required>
              <option value="">Selecione</option>
              <option *ngFor="let p of patients" [value]="p.id">{{ p.name }}</option>
            </select>
          </label>
          <label class="field">
            <span>Procedimento</span>
            <select name="waitlistProcedure" [(ngModel)]="waitlistForm.procedureId">
              <option value="">Qualquer</option>
              <option *ngFor="let p of procedures" [value]="p.id">{{ p.name }}</option>
            </select>
          </label>
          <label class="field">
            <span>Prioridade (1 = alta)</span>
            <input name="waitlistPriority" type="number" min="1" max="5" [(ngModel)]="waitlistForm.priority" />
          </label>
          <label class="field">
            <span>Disponibilidade</span>
            <input name="waitlistAvailability" maxlength="300" [(ngModel)]="waitlistForm.availability" placeholder="Ex: manhãs de sexta" />
          </label>
        </div>
        <label class="field">
          <span>Observações</span>
          <input name="waitlistNotes" maxlength="1000" [(ngModel)]="waitlistForm.notes" />
        </label>
        <div class="form-actions">
          <button class="btn primary" type="submit" [disabled]="waitlistSaving || !waitlistForm.patientId">
            {{ waitlistSaving ? 'Adicionando...' : 'Adicionar à lista' }}
          </button>
        </div>
      </form>

      <p class="empty section-gap" *ngIf="waitlistLoading">Carregando lista...</p>
      <p class="empty section-gap" *ngIf="!waitlistLoading && !waitlist.length">
        Nenhum paciente na lista de espera.
      </p>

      <table class="table section-gap" *ngIf="!waitlistLoading && waitlist.length">
        <thead>
          <tr>
            <th>Paciente</th>
            <th>Procedimento</th>
            <th>Prioridade</th>
            <th>Disponibilidade</th>
            <th>Status</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          <tr *ngFor="let w of waitlist">
            <td>
              <strong>{{ w.patientName }}</strong>
              <div class="hint">{{ w.patientPhone }}</div>
            </td>
            <td>{{ w.procedureName || 'Qualquer' }}</td>
            <td>P{{ w.priority }}</td>
            <td>{{ w.availability || '-' }}</td>
            <td><span class="tag" [ngClass]="waitlistClass(w.status)">{{ waitlistLabel(w.status) }}</span></td>
            <td class="table-actions">
              <button class="btn" type="button" *ngIf="w.status !== 'aceito'" (click)="startOffer(w)">Ofertar</button>
              <button class="btn" type="button" *ngIf="w.status === 'aguardando' || w.status === 'ofertado'" (click)="setWaitlistStatus(w, 'aceito')">
                Aceitar
              </button>
              <button class="btn danger" type="button" (click)="removeWaitlist(w)">Remover</button>
            </td>
          </tr>
        </tbody>
      </table>

      <div class="card section-gap" *ngIf="offer.id">
        <div class="toolbar">
          <div>
            <h4>Ofertar horário</h4>
            <p class="hint">A mensagem é opcional: marque para enviar pelo WhatsApp conectado.</p>
          </div>
          <button class="btn" type="button" (click)="offer.id = ''">Fechar</button>
        </div>
        <div class="form-row">
          <label class="field">
            <span>Horário ofertado *</span>
            <input name="offerSlot" maxlength="120" [(ngModel)]="offer.slot" placeholder="Ex: Sexta 10:00 com Dra. Helena" />
          </label>
          <label class="field checkbox">
            <span><input type="checkbox" name="offerNotify" [(ngModel)]="offer.notify" /> Enviar pelo WhatsApp</span>
          </label>
        </div>
        <div class="form-actions">
          <button class="btn primary" type="button" [disabled]="offer.saving || !offer.slot" (click)="confirmOffer()">
            {{ offer.saving ? 'Ofertando...' : 'Registrar oferta' }}
          </button>
        </div>
      </div>
    </div>

    <!-- Recall -->
    <div class="card section-gap" *ngIf="tab === 'recalls'">
      <div class="toolbar">
        <div>
          <h3>Recall de retorno</h3>
          <p class="hint">Pacientes sem retorno no período configurado ({{ recallDays }} dias).</p>
        </div>
        <div class="toolbar-actions">
          <button class="btn primary" type="button" [disabled]="generating" (click)="generateRecalls()">
            {{ generating ? 'Gerando...' : 'Gerar recalls' }}
          </button>
          <button class="btn" type="button" (click)="loadRecalls()">Atualizar</button>
        </div>
      </div>

      <p class="hint" *ngIf="lastGenerated !== null">
        Última geração: {{ lastGenerated }} novo(s) recall(s). Pacientes no prazo ou já listados são ignorados.
      </p>

      <form class="section-gap" (ngSubmit)="addRecall()">
        <div class="form-row">
          <label class="field">
            <span>Adicionar manualmente</span>
            <select name="recallPatient" [(ngModel)]="recallForm.patientId" required>
              <option value="">Selecione o paciente</option>
              <option *ngFor="let p of patients" [value]="p.id">{{ p.name }}</option>
            </select>
          </label>
          <label class="field">
            <span>Observações</span>
            <input name="recallNotes" maxlength="1000" [(ngModel)]="recallForm.notes" />
          </label>
        </div>
        <div class="form-actions">
          <button class="btn" type="submit" [disabled]="recallSaving || !recallForm.patientId">
            {{ recallSaving ? 'Adicionando...' : 'Adicionar recall' }}
          </button>
        </div>
      </form>

      <p class="empty section-gap" *ngIf="recallsLoading">Carregando recalls...</p>
      <p class="empty section-gap" *ngIf="!recallsLoading && !recalls.length">
        Nenhum recall pendente.
      </p>

      <table class="table section-gap" *ngIf="!recallsLoading && recalls.length">
        <thead>
          <tr>
            <th>Paciente</th>
            <th>Último atendimento</th>
            <th>Próximo contato</th>
            <th>Status</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          <tr *ngFor="let r of recalls">
            <td>
              <strong>{{ r.patientName }}</strong>
              <div class="hint">{{ r.patientPhone }}</div>
            </td>
            <td>{{ fmtDate(r.lastVisitAt) }}</td>
            <td>{{ fmtDate(r.nextContactAt) }}</td>
            <td><span class="tag" [ngClass]="recallClass(r.status)">{{ recallLabel(r.status) }}</span></td>
            <td class="table-actions">
              <button class="btn" type="button" *ngIf="r.status === 'pendente'" (click)="setRecallStatus(r, 'contatado')">Contatado</button>
              <button class="btn" type="button" *ngIf="r.status !== 'agendado'" (click)="setRecallStatus(r, 'agendado')">Agendado</button>
              <button class="btn" type="button" *ngIf="r.status !== 'ignorado'" (click)="setRecallStatus(r, 'ignorado')">Ignorar</button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  `,
})
export class FollowUpComponent implements OnInit {
  tab: Tab = 'reminders';

  reminders: any[] = [];
  remindersLoading = false;
  remindersAll = false;
  sendingId = '';

  waitlist: any[] = [];
  waitlistLoading = false;
  waitlistSaving = false;
  waitlistForm: any = { patientId: '', procedureId: '', priority: 3, availability: '', notes: '' };

  offer: any = { id: '', slot: '', notify: false, saving: false };

  recalls: any[] = [];
  recallsLoading = false;
  recallSaving = false;
  generating = false;
  lastGenerated: number | null = null;
  recallForm: any = { patientId: '', notes: '' };
  recallDays = 180;

  patients: any[] = [];
  procedures: any[] = [];

  constructor(private api: ApiService) {}

  ngOnInit(): void {
    this.loadReference();
    this.loadReminders();
  }

  setTab(tab: Tab): void {
    this.tab = tab;
    if (tab === 'reminders') this.loadReminders();
    if (tab === 'waitlist') this.loadWaitlist();
    if (tab === 'recalls') this.loadRecalls();
  }

  async loadReference(): Promise<void> {
    const [patients, procedures] = await Promise.allSettled([
      this.api.get<any>('/api/patients?status=active'),
      this.api.get<any>('/api/procedures'),
    ]);
    this.patients = patients.status === 'fulfilled' ? patients.value.patients || [] : [];
    this.procedures = procedures.status === 'fulfilled' ? procedures.value.procedures || [] : [];
  }

  async loadReminders(): Promise<void> {
    this.remindersLoading = true;
    try {
      const query = this.remindersAll ? '?all=true' : '';
      const data = await this.api.get<any>(`/api/reminders${query}`);
      this.reminders = data.reminders || [];
    } catch (error: any) {
      this.reminders = [];
      this.showToast(error.message, 'error');
    } finally {
      this.remindersLoading = false;
    }
  }

  async sendReminder(item: any): Promise<void> {
    this.sendingId = item.id;
    try {
      await this.api.post(`/api/appointments/${item.id}/remind`, {});
      this.showToast(`Lembrete enviado para ${item.patientName}.`);
      await this.loadReminders();
    } catch (error: any) {
      this.showToast(error.message, 'error');
    } finally {
      this.sendingId = '';
    }
  }

  async loadWaitlist(): Promise<void> {
    this.waitlistLoading = true;
    try {
      const data = await this.api.get<any>('/api/waitlist');
      this.waitlist = data.waitlist || [];
    } catch (error: any) {
      this.waitlist = [];
      this.showToast(error.message, 'error');
    } finally {
      this.waitlistLoading = false;
    }
  }

  async addWaitlist(): Promise<void> {
    if (!this.waitlistForm.patientId) return;
    this.waitlistSaving = true;
    try {
      await this.api.post('/api/waitlist', this.waitlistForm);
      this.showToast('Paciente adicionado à lista de espera.');
      this.waitlistForm = { patientId: '', procedureId: '', priority: 3, availability: '', notes: '' };
      await this.loadWaitlist();
    } catch (error: any) {
      this.showToast(error.message, 'error');
    } finally {
      this.waitlistSaving = false;
    }
  }

  startOffer(entry: any): void {
    this.offer = { id: entry.id, slot: '', notify: false, saving: false };
  }

  async confirmOffer(): Promise<void> {
    if (!this.offer.id || !this.offer.slot) return;
    this.offer.saving = true;
    try {
      await this.api.post(`/api/waitlist/${this.offer.id}/offer`, {
        slot: this.offer.slot,
        notify: this.offer.notify,
      });
      this.showToast(this.offer.notify ? 'Oferta registrada e enviada.' : 'Oferta registrada.');
      this.offer = { id: '', slot: '', notify: false, saving: false };
      await this.loadWaitlist();
    } catch (error: any) {
      this.showToast(error.message, 'error');
    } finally {
      this.offer.saving = false;
    }
  }

  async setWaitlistStatus(entry: any, status: string): Promise<void> {
    try {
      await this.api.put(`/api/waitlist/${entry.id}`, { status });
      this.showToast('Lista de espera atualizada.');
      await this.loadWaitlist();
    } catch (error: any) {
      this.showToast(error.message, 'error');
    }
  }

  async removeWaitlist(entry: any): Promise<void> {
    if (!window.confirm(`Remover ${entry.patientName} da lista de espera?`)) return;
    try {
      await this.api.delete(`/api/waitlist/${entry.id}`);
      this.showToast('Entrada removida.');
      await this.loadWaitlist();
    } catch (error: any) {
      this.showToast(error.message, 'error');
    }
  }

  async loadRecalls(): Promise<void> {
    this.recallsLoading = true;
    try {
      const data = await this.api.get<any>('/api/recalls');
      this.recalls = data.recalls || [];
    } catch (error: any) {
      this.recalls = [];
      this.showToast(error.message, 'error');
    } finally {
      this.recallsLoading = false;
    }
  }

  async generateRecalls(): Promise<void> {
    this.generating = true;
    try {
      const data = await this.api.post<any>('/api/recalls/generate', {});
      this.lastGenerated = data.created?.length || 0;
      this.recallDays = data.days || this.recallDays;
      this.showToast(`${this.lastGenerated} recall(s) gerado(s).`);
      await this.loadRecalls();
    } catch (error: any) {
      this.showToast(error.message, 'error');
    } finally {
      this.generating = false;
    }
  }

  async addRecall(): Promise<void> {
    if (!this.recallForm.patientId) return;
    this.recallSaving = true;
    try {
      await this.api.post('/api/recalls', {
        patientId: this.recallForm.patientId,
        notes: this.recallForm.notes,
      });
      this.showToast('Recall adicionado.');
      this.recallForm = { patientId: '', notes: '' };
      await this.loadRecalls();
    } catch (error: any) {
      this.showToast(error.message, 'error');
    } finally {
      this.recallSaving = false;
    }
  }

  async setRecallStatus(recall: any, status: string): Promise<void> {
    try {
      await this.api.put(`/api/recalls/${recall.id}`, { status });
      this.showToast('Recall atualizado.');
      await this.loadRecalls();
    } catch (error: any) {
      this.showToast(error.message, 'error');
    }
  }

  waitlistLabel(status: string): string {
    return WAITLIST_LABEL[status] || status;
  }

  waitlistClass(status: string): string {
    if (status === 'aceito') return 'ok';
    if (status === 'ofertado') return 'info';
    if (status === 'recusado' || status === 'expirado') return 'muted';
    return 'muted';
  }

  recallLabel(status: string): string {
    return RECALL_LABEL[status] || status;
  }

  recallClass(status: string): string {
    if (status === 'agendado') return 'ok';
    if (status === 'contatado') return 'info';
    if (status === 'ignorado') return 'muted';
    return 'muted';
  }

  fmt(value: string): string {
    if (!value) return '-';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '-';
    return date.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
  }

  fmtDate(value: string): string {
    if (!value) return '-';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '-';
    return date.toLocaleDateString('pt-BR');
  }

  private showToast(message: string, type: 'ok' | 'error' = 'ok'): void {
    const el = document.querySelector('.toast') as HTMLElement | null;
    if (!el) return;
    el.textContent = message;
    el.classList.toggle('error', type === 'error');
    el.hidden = false;
    setTimeout(() => {
      el.hidden = true;
    }, 4000);
  }
}

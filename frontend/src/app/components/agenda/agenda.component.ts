import { CommonModule } from '@angular/common';
import { Component, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../services/api.service';

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function dateKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function todayKey(): string {
  return dateKey(new Date());
}

function keyFromIso(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return todayKey();
  return dateKey(date);
}

const STATUS_LABEL: Record<string, string> = {
  agendado: 'Agendado',
  confirmado: 'Confirmado',
  atendido: 'Atendido',
  faltou: 'Faltou',
  cancelado: 'Cancelado',
  reagendado: 'Reagendado',
};

@Component({
  selector: 'app-agenda',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="card">
      <div class="toolbar">
        <div>
          <h2>Agenda</h2>
          <p class="hint">{{ dateLabel }}</p>
        </div>
        <div class="agenda-date">
          <button class="btn" type="button" (click)="shiftDate(-1)" aria-label="Dia anterior">&lsaquo;</button>
          <input type="date" [(ngModel)]="date" (ngModelChange)="onDateChange()" />
          <button class="btn" type="button" (click)="shiftDate(1)" aria-label="Proximo dia">&rsaquo;</button>
          <button class="btn" type="button" (click)="goToday()">Hoje</button>
          <button class="btn primary" type="button" (click)="openForm()">Nova consulta</button>
        </div>
      </div>

      <div class="grid cols-4">
        <div class="stat">
          <div class="stat-label">Consultas do dia</div>
          <div class="stat-value">{{ appointments.length }}</div>
        </div>
        <div class="stat">
          <div class="stat-label">Confirmadas</div>
          <div class="stat-value">{{ countStatus('confirmado') }}</div>
        </div>
        <div class="stat">
          <div class="stat-label">Atendidas</div>
          <div class="stat-value">{{ countStatus('atendido') }}</div>
        </div>
        <div class="stat">
          <div class="stat-label">Faltas e cancelamentos</div>
          <div class="stat-value">{{ countStatus('faltou') + countStatus('cancelado') }}</div>
        </div>
      </div>

      <p class="empty section-gap" *ngIf="loading">Carregando agenda...</p>
      <p class="empty section-gap" *ngIf="!loading && !appointments.length">
        Nenhuma consulta neste dia. Use "Nova consulta" para agendar.
      </p>

      <table class="table section-gap" *ngIf="!loading && appointments.length">
        <thead>
          <tr>
            <th>Horario</th>
            <th>Paciente</th>
            <th>Procedimento</th>
            <th>Dentista / sala</th>
            <th>Status</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          <tr *ngFor="let a of appointments">
            <td>
              <strong>{{ time(a.start) }}</strong>
              <div class="hint">{{ time(a.end) }}</div>
            </td>
            <td>
              {{ a.patientName }}
              <div class="hint">{{ a.patientPhone }}</div>
            </td>
            <td>{{ a.procedureName || '-' }}</td>
            <td>
              {{ a.dentist || '-' }}
              <div class="hint" *ngIf="a.room">{{ a.room }}</div>
            </td>
            <td><span [ngClass]="['tag', statusClass(a.status)]">{{ statusLabel(a.status) }}</span></td>
            <td class="table-actions">
              <button class="btn" type="button" *ngIf="a.status === 'agendado'" (click)="setStatus(a, 'confirmado')">
                Confirmar
              </button>
              <button class="btn" type="button" *ngIf="a.status === 'agendado' || a.status === 'confirmado'" (click)="setStatus(a, 'atendido')">
                Atendido
              </button>
              <button class="btn" type="button" *ngIf="a.status === 'agendado' || a.status === 'confirmado'" (click)="setStatus(a, 'faltou')">
                Faltou
              </button>
              <button class="btn" type="button" *ngIf="a.status !== 'cancelado' && a.status !== 'atendido'" (click)="startReschedule(a)">
                Reagendar
              </button>
              <button class="btn danger" type="button" *ngIf="a.status !== 'cancelado'" (click)="cancel(a)">Cancelar</button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <div class="card section-gap" *ngIf="formOpen">
      <div class="toolbar">
        <div>
          <h2>Nova consulta</h2>
          <p class="hint">Horarios livres de {{ dateLabel }}. O intervalo segue o procedimento escolhido.</p>
        </div>
        <button class="btn" type="button" (click)="formOpen = false">Fechar</button>
      </div>

      <form (ngSubmit)="createAppointment()">
        <div class="form-row">
          <label class="field">
            <span>Paciente *</span>
            <select name="patientId" [(ngModel)]="form.patientId" required>
              <option value="">Selecione o paciente</option>
              <option *ngFor="let p of patients" [value]="p.id">{{ p.name }} - {{ p.phone }}</option>
            </select>
          </label>
          <label class="field">
            <span>Procedimento</span>
            <select name="procedureId" [(ngModel)]="form.procedureId" (ngModelChange)="loadSlots()">
              <option value="">Duracao padrao da clinica</option>
              <option *ngFor="let p of procedures" [value]="p.id">
                {{ p.name }} ({{ p.durationMin }} min)
              </option>
            </select>
          </label>
          <label class="field">
            <span>Dentista</span>
            <input name="dentist" maxlength="120" [(ngModel)]="form.dentist" />
          </label>
          <label class="field">
            <span>Sala / cadeira</span>
            <input name="room" maxlength="60" [(ngModel)]="form.room" />
          </label>
        </div>
        <label class="field">
          <span>Observacoes</span>
          <input name="notes" maxlength="2000" [(ngModel)]="form.notes" />
        </label>

        <p class="empty" *ngIf="slotsLoading">Carregando horarios...</p>
        <p class="empty" *ngIf="!slotsLoading && slotsLoaded && !slots.length">
          Nenhum horario livre neste dia para essa duracao.
        </p>
        <div class="slot-grid" *ngIf="!slotsLoading && slots.length">
          <button
            class="slot"
            type="button"
            *ngFor="let slot of slots"
            [class.active]="form.time === slot.clock"
            (click)="form.time = slot.clock"
          >
            {{ slot.clock }}
          </button>
        </div>

        <div class="form-actions">
          <button class="btn primary" type="submit" [disabled]="saving || !form.patientId || !form.time">
            {{ saving ? 'Agendando...' : 'Agendar consulta' }}
          </button>
          <span class="hint" *ngIf="form.time">Horario selecionado: {{ form.time }}</span>
          <span class="hint" *ngIf="!patients.length">Cadastre um paciente na aba Pacientes primeiro.</span>
        </div>
      </form>
    </div>

    <div class="card section-gap" *ngIf="rescheduleId">
      <div class="toolbar">
        <div>
          <h2>Reagendar consulta</h2>
          <p class="hint">Escolha um novo horario livre. A consulta atual fica reservada ate a confirmacao.</p>
        </div>
        <button class="btn" type="button" (click)="rescheduleId = ''">Fechar</button>
      </div>
      <div class="agenda-date">
        <input type="date" [(ngModel)]="rescheduleDate" (ngModelChange)="loadRescheduleSlots()" />
      </div>
      <p class="empty" *ngIf="rescheduleLoading">Carregando horarios...</p>
      <p class="empty" *ngIf="!rescheduleLoading && !rescheduleSlots.length">Nenhum horario livre neste dia.</p>
      <div class="slot-grid" *ngIf="!rescheduleLoading && rescheduleSlots.length">
        <button
          class="slot"
          type="button"
          *ngFor="let slot of rescheduleSlots"
          [class.active]="rescheduleTime === slot.clock"
          (click)="rescheduleTime = slot.clock"
        >
          {{ slot.clock }}
        </button>
      </div>
      <div class="form-actions">
        <button class="btn primary" type="button" [disabled]="rescheduling || !rescheduleTime" (click)="confirmReschedule()">
          {{ rescheduling ? 'Reagendando...' : 'Confirmar novo horario' }}
        </button>
      </div>
    </div>

    <div class="card section-gap">
      <div class="toolbar">
        <div>
          <h2>Procedimentos</h2>
          <p class="hint">A duracao e o valor sao usados na agenda e no atendimento pela IA.</p>
        </div>
        <button class="btn" type="button" (click)="startProcedure()">Novo procedimento</button>
      </div>

      <p class="empty" *ngIf="!procedures.length">Nenhum procedimento cadastrado.</p>
      <table class="table" *ngIf="procedures.length">
        <thead>
          <tr>
            <th>Procedimento</th>
            <th>Categoria</th>
            <th>Duracao</th>
            <th>Valor</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          <tr *ngFor="let p of procedures">
            <td>{{ p.name }}</td>
            <td>{{ p.category || 'Geral' }}</td>
            <td>{{ p.durationMin }} min</td>
            <td>{{ money(p.price) }}</td>
            <td class="table-actions">
              <button class="btn" type="button" (click)="editProcedure(p)">Editar</button>
              <button class="btn danger" type="button" (click)="deactivateProcedure(p)">Desativar</button>
            </td>
          </tr>
        </tbody>
      </table>

      <form class="section-gap" *ngIf="procedureOpen" (ngSubmit)="saveProcedure()">
        <div class="form-row">
          <label class="field">
            <span>Nome *</span>
            <input name="procedureName" maxlength="120" [(ngModel)]="procedureForm.name" required />
          </label>
          <label class="field">
            <span>Categoria</span>
            <input name="procedureCategory" maxlength="60" [(ngModel)]="procedureForm.category" />
          </label>
          <label class="field">
            <span>Duracao (min)</span>
            <input name="procedureDuration" type="number" min="5" max="480" [(ngModel)]="procedureForm.durationMin" />
          </label>
          <label class="field">
            <span>Valor (R$)</span>
            <input name="procedurePrice" type="number" min="0" step="0.01" [(ngModel)]="procedureForm.price" />
          </label>
        </div>
        <div class="form-actions">
          <button class="btn primary" type="submit" [disabled]="procedureSaving">
            {{ procedureSaving ? 'Salvando...' : 'Salvar procedimento' }}
          </button>
          <button class="btn" type="button" (click)="procedureOpen = false">Cancelar</button>
        </div>
      </form>
    </div>
  `,
})
export class AgendaComponent implements OnInit {
  date = todayKey();
  appointments: any[] = [];
  patients: any[] = [];
  procedures: any[] = [];
  slots: any[] = [];
  loading = false;
  saving = false;
  slotsLoading = false;
  slotsLoaded = false;
  formOpen = false;
  form: any = { patientId: '', procedureId: '', dentist: '', room: '', notes: '', time: '' };

  rescheduleId = '';
  rescheduleDate = todayKey();
  rescheduleTime = '';
  rescheduleSlots: any[] = [];
  rescheduleLoading = false;
  rescheduling = false;

  procedureOpen = false;
  procedureSaving = false;
  procedureEditingId = '';
  procedureForm: any = { name: '', category: '', durationMin: 30, price: 0 };

  constructor(private api: ApiService) {}

  ngOnInit(): void {
    this.loadAll();
  }

  get dateLabel(): string {
    const date = new Date(`${this.date}T12:00:00`);
    if (Number.isNaN(date.getTime())) return this.date;
    return date.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' });
  }

  countStatus(status: string): number {
    return this.appointments.filter((item) => item.status === status).length;
  }

  statusLabel(status: string): string {
    return STATUS_LABEL[status] || status;
  }

  statusClass(status: string): string {
    if (status === 'confirmado') return 'ok';
    if (status === 'atendido') return 'info';
    if (status === 'faltou' || status === 'cancelado') return 'bad';
    return 'muted';
  }

  time(iso: string): string {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '';
    return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  money(value: number): string {
    return Number(value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }

  shiftDate(days: number): void {
    const date = new Date(`${this.date}T12:00:00`);
    date.setDate(date.getDate() + days);
    this.date = dateKey(date);
    this.onDateChange();
  }

  goToday(): void {
    this.date = todayKey();
    this.onDateChange();
  }

  onDateChange(): void {
    this.loadAppointments();
    if (this.formOpen) this.loadSlots();
  }

  async loadAll(): Promise<void> {
    await Promise.allSettled([this.loadAppointments(), this.loadPatients(), this.loadProcedures()]);
  }

  async loadAppointments(): Promise<void> {
    this.loading = true;
    try {
      const data = await this.api.get<any>(`/api/appointments?date=${encodeURIComponent(this.date)}`);
      this.appointments = data.appointments || [];
    } catch (error: any) {
      this.appointments = [];
      this.showToast(error.message, 'error');
    } finally {
      this.loading = false;
    }
  }

  async loadPatients(): Promise<void> {
    try {
      const data = await this.api.get<any>('/api/patients?status=active');
      this.patients = data.patients || [];
    } catch {
      this.patients = [];
    }
  }

  async loadProcedures(): Promise<void> {
    try {
      const data = await this.api.get<any>('/api/procedures');
      this.procedures = data.procedures || [];
    } catch {
      this.procedures = [];
    }
  }

  openForm(): void {
    this.form = { patientId: '', procedureId: '', dentist: '', room: '', notes: '', time: '' };
    this.formOpen = true;
    this.loadSlots();
  }

  async loadSlots(): Promise<void> {
    if (!this.formOpen) return;
    this.slotsLoading = true;
    this.slotsLoaded = false;
    try {
      const query = this.form.procedureId ? `&procedureId=${encodeURIComponent(this.form.procedureId)}` : '';
      const data = await this.api.get<any>(`/api/availability?date=${encodeURIComponent(this.date)}${query}`);
      this.slots = data.slots || [];
      if (!this.slots.some((slot: any) => slot.clock === this.form.time)) this.form.time = '';
    } catch (error: any) {
      this.slots = [];
      this.showToast(error.message, 'error');
    } finally {
      this.slotsLoading = false;
      this.slotsLoaded = true;
    }
  }

  async createAppointment(): Promise<void> {
    if (!this.form.patientId || !this.form.time) {
      this.showToast('Escolha o paciente e um horario livre.', 'error');
      return;
    }
    this.saving = true;
    try {
      await this.api.post('/api/appointments', {
        patientId: this.form.patientId,
        procedureId: this.form.procedureId,
        start: `${this.date} ${this.form.time}`,
        dentist: this.form.dentist,
        room: this.form.room,
        notes: this.form.notes,
      });
      this.showToast('Consulta agendada.');
      this.formOpen = false;
      await this.loadAppointments();
      await this.loadSlots();
    } catch (error: any) {
      this.showToast(error.message, 'error');
    } finally {
      this.saving = false;
    }
  }

  async setStatus(appointment: any, status: string): Promise<void> {
    try {
      await this.api.post(`/api/appointments/${appointment.id}/status`, { status });
      this.showToast('Status atualizado.');
      await this.loadAppointments();
    } catch (error: any) {
      this.showToast(error.message, 'error');
    }
  }

  async cancel(appointment: any): Promise<void> {
    const reason = window.prompt('Motivo do cancelamento (opcional):', '');
    if (reason === null) return;
    try {
      await this.api.post(`/api/appointments/${appointment.id}/cancel`, { reason });
      this.showToast('Consulta cancelada.');
      await this.loadAppointments();
    } catch (error: any) {
      this.showToast(error.message, 'error');
    }
  }

  startReschedule(appointment: any): void {
    this.rescheduleId = appointment.id;
    this.rescheduleDate = keyFromIso(appointment.start);
    this.rescheduleTime = '';
    this.loadRescheduleSlots();
  }

  async loadRescheduleSlots(): Promise<void> {
    if (!this.rescheduleId) return;
    this.rescheduleLoading = true;
    this.rescheduleTime = '';
    try {
      const data = await this.api.get<any>(
        `/api/availability?date=${encodeURIComponent(this.rescheduleDate)}&excludeId=${encodeURIComponent(this.rescheduleId)}`,
      );
      this.rescheduleSlots = data.slots || [];
    } catch (error: any) {
      this.rescheduleSlots = [];
      this.showToast(error.message, 'error');
    } finally {
      this.rescheduleLoading = false;
    }
  }

  async confirmReschedule(): Promise<void> {
    if (!this.rescheduleId || !this.rescheduleTime) return;
    this.rescheduling = true;
    try {
      await this.api.post(`/api/appointments/${this.rescheduleId}/reschedule`, {
        start: `${this.rescheduleDate} ${this.rescheduleTime}`,
      });
      this.showToast('Consulta reagendada.');
      this.rescheduleId = '';
      await this.loadAppointments();
    } catch (error: any) {
      this.showToast(error.message, 'error');
    } finally {
      this.rescheduling = false;
    }
  }

  startProcedure(): void {
    this.procedureEditingId = '';
    this.procedureForm = { name: '', category: '', durationMin: 30, price: 0 };
    this.procedureOpen = true;
  }

  editProcedure(procedure: any): void {
    this.procedureEditingId = procedure.id;
    this.procedureForm = {
      name: procedure.name || '',
      category: procedure.category || '',
      durationMin: procedure.durationMin || 30,
      price: procedure.price || 0,
    };
    this.procedureOpen = true;
  }

  async saveProcedure(): Promise<void> {
    if (!String(this.procedureForm.name || '').trim()) {
      this.showToast('Informe o nome do procedimento.', 'error');
      return;
    }
    this.procedureSaving = true;
    try {
      const payload = {
        name: this.procedureForm.name,
        category: this.procedureForm.category,
        durationMin: this.procedureForm.durationMin,
        price: this.procedureForm.price,
      };
      if (this.procedureEditingId) {
        await this.api.put(`/api/procedures/${this.procedureEditingId}`, payload);
        this.showToast('Procedimento atualizado.');
      } else {
        await this.api.post('/api/procedures', payload);
        this.showToast('Procedimento cadastrado.');
      }
      this.procedureOpen = false;
      await this.loadProcedures();
      if (this.formOpen) await this.loadSlots();
    } catch (error: any) {
      this.showToast(error.message, 'error');
    } finally {
      this.procedureSaving = false;
    }
  }

  async deactivateProcedure(procedure: any): Promise<void> {
    if (!window.confirm(`Desativar o procedimento ${procedure.name}?`)) return;
    try {
      await this.api.delete(`/api/procedures/${procedure.id}`);
      this.showToast('Procedimento desativado.');
      await this.loadProcedures();
    } catch (error: any) {
      this.showToast(error.message, 'error');
    }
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

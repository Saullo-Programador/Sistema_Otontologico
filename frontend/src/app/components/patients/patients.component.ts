import { CommonModule } from '@angular/common';
import { Component, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../services/api.service';

function emptyForm(): any {
  return {
    name: '',
    phone: '',
    cpf: '',
    birthDate: '',
    gender: '',
    address: '',
    emergencyContact: '',
    insurance: '',
    notes: '',
    tagsText: '',
    active: true,
  };
}

@Component({
  selector: 'app-patients',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="card">
      <div class="toolbar">
        <div>
          <h2>Pacientes</h2>
          <p class="hint">{{ patients.length }} ficha(s) nesta lista.</p>
        </div>
        <div class="toolbar-actions">
          <input
            class="search-input"
            type="search"
            placeholder="Buscar por nome, telefone ou CPF"
            [(ngModel)]="filter"
            (ngModelChange)="onFilterChange()"
          />
          <select class="search-input" [(ngModel)]="statusFilter" (ngModelChange)="load()">
            <option value="active">Ativos</option>
            <option value="inactive">Inativos</option>
            <option value="all">Todos</option>
          </select>
          <button class="btn primary" type="button" (click)="startCreate()">Novo paciente</button>
        </div>
      </div>

      <p class="empty" *ngIf="loading">Carregando pacientes...</p>
      <p class="empty" *ngIf="!loading && !patients.length">
        {{ filter ? 'Nenhum paciente encontrado para esta busca.' : 'Nenhum paciente cadastrado ainda.' }}
      </p>

      <table class="table" *ngIf="!loading && patients.length">
        <thead>
          <tr>
            <th>Paciente</th>
            <th>Convenio</th>
            <th>Ultimo atendimento</th>
            <th>Proxima consulta</th>
            <th>Status</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          <tr *ngFor="let p of patients">
            <td>
              <strong>{{ p.name }}</strong>
              <div class="hint">{{ p.phone }}</div>
            </td>
            <td>{{ p.insurance || '-' }}</td>
            <td>{{ p.lastAppointment ? fmt(p.lastAppointment.start) : '-' }}</td>
            <td>{{ p.nextAppointment ? fmt(p.nextAppointment.start) : '-' }}</td>
            <td>
              <span class="tag" [class.muted]="p.active === false">{{ p.active === false ? 'Inativo' : 'Ativo' }}</span>
            </td>
            <td class="table-actions">
              <button class="btn" type="button" (click)="startEdit(p)">Editar</button>
              <button class="btn" type="button" *ngIf="p.active === false" (click)="setActive(p, true)">Reativar</button>
              <button class="btn danger" type="button" *ngIf="p.active !== false" (click)="setActive(p, false)">Desativar</button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <div class="card section-gap" *ngIf="formOpen">
      <div class="toolbar">
        <div>
          <h2>{{ editingId ? 'Editar paciente' : 'Novo paciente' }}</h2>
          <p class="hint">O telefone vincula automaticamente a ficha ao atendimento do WhatsApp.</p>
        </div>
        <button class="btn" type="button" (click)="formOpen = false">Fechar</button>
      </div>

      <form (ngSubmit)="save()">
        <div class="form-row">
          <label class="field">
            <span>Nome *</span>
            <input name="name" maxlength="120" [(ngModel)]="form.name" required />
          </label>
          <label class="field">
            <span>Telefone com DDD *</span>
            <input name="phone" maxlength="20" [(ngModel)]="form.phone" required />
          </label>
          <label class="field">
            <span>CPF</span>
            <input name="cpf" maxlength="14" [(ngModel)]="form.cpf" />
          </label>
          <label class="field">
            <span>Data de nascimento</span>
            <input name="birthDate" type="date" [(ngModel)]="form.birthDate" />
          </label>
          <label class="field">
            <span>Genero</span>
            <input name="gender" maxlength="20" [(ngModel)]="form.gender" />
          </label>
          <label class="field">
            <span>Convenio</span>
            <input name="insurance" maxlength="120" [(ngModel)]="form.insurance" />
          </label>
          <label class="field">
            <span>Contato de emergencia</span>
            <input name="emergencyContact" maxlength="200" [(ngModel)]="form.emergencyContact" />
          </label>
          <label class="field">
            <span>Tags (separadas por virgula)</span>
            <input name="tags" [(ngModel)]="form.tagsText" />
          </label>
        </div>
        <label class="field">
          <span>Endereco</span>
          <input name="address" maxlength="300" [(ngModel)]="form.address" />
        </label>
        <label class="field">
          <span>Observacoes</span>
          <textarea name="notes" rows="3" maxlength="4000" [(ngModel)]="form.notes"></textarea>
        </label>
        <label class="field checkbox">
          <span><input type="checkbox" name="active" [(ngModel)]="form.active" /> Paciente ativo</span>
        </label>
        <div class="form-actions">
          <button class="btn primary" type="submit" [disabled]="saving">
            {{ saving ? 'Salvando...' : 'Salvar paciente' }}
          </button>
          <button class="btn" type="button" (click)="formOpen = false">Cancelar</button>
        </div>
      </form>
    </div>
  `,
})
export class PatientsComponent implements OnInit {
  patients: any[] = [];
  loading = false;
  saving = false;
  filter = '';
  statusFilter = 'active';
  formOpen = false;
  editingId = '';
  form: any = emptyForm();
  private filterTimer: any;

  constructor(private api: ApiService) {}

  ngOnInit(): void {
    this.load();
  }

  fmt(iso: string): string {
    if (!iso) return '-';
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '-';
    return date.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
  }

  onFilterChange(): void {
    clearTimeout(this.filterTimer);
    this.filterTimer = setTimeout(() => this.load(), 250);
  }

  async load(): Promise<void> {
    this.loading = true;
    try {
      const data = await this.api.get<any>(
        `/api/patients?q=${encodeURIComponent(this.filter)}&status=${encodeURIComponent(this.statusFilter)}`,
      );
      this.patients = data.patients || [];
    } catch (error: any) {
      this.patients = [];
      this.showToast(error.message, 'error');
    } finally {
      this.loading = false;
    }
  }

  startCreate(): void {
    this.editingId = '';
    this.form = emptyForm();
    this.formOpen = true;
  }

  startEdit(patient: any): void {
    this.editingId = patient.id;
    this.form = {
      name: patient.name || '',
      phone: patient.phone || '',
      cpf: patient.cpf || '',
      birthDate: patient.birthDate || '',
      gender: patient.gender || '',
      address: patient.address || '',
      emergencyContact: patient.emergencyContact || '',
      insurance: patient.insurance || '',
      notes: patient.notes || '',
      tagsText: (patient.tags || []).join(', '),
      active: patient.active !== false,
    };
    this.formOpen = true;
  }

  async save(): Promise<void> {
    if (!String(this.form.name || '').trim() || !String(this.form.phone || '').trim()) {
      this.showToast('Informe nome e telefone do paciente.', 'error');
      return;
    }
    this.saving = true;
    try {
      const payload: any = {
        name: this.form.name,
        phone: this.form.phone,
        cpf: this.form.cpf,
        birthDate: this.form.birthDate,
        gender: this.form.gender,
        address: this.form.address,
        emergencyContact: this.form.emergencyContact,
        insurance: this.form.insurance,
        notes: this.form.notes,
        tags: String(this.form.tagsText || '')
          .split(',')
          .map((tag) => tag.trim())
          .filter(Boolean),
        active: this.form.active,
      };
      if (this.editingId) {
        await this.api.put(`/api/patients/${this.editingId}`, payload);
        this.showToast('Paciente atualizado.');
      } else {
        await this.api.post('/api/patients', payload);
        this.showToast('Paciente cadastrado.');
      }
      this.formOpen = false;
      await this.load();
    } catch (error: any) {
      this.showToast(error.message, 'error');
    } finally {
      this.saving = false;
    }
  }

  async setActive(patient: any, active: boolean): Promise<void> {
    if (!active) {
      const confirmed = window.confirm(
        `Desativar a ficha de ${patient.name}? O historico, consultas e prontuario continuam guardados.`,
      );
      if (!confirmed) return;
    }
    try {
      await this.api.put(`/api/patients/${patient.id}`, { active });
      this.showToast(active ? 'Paciente reativado.' : 'Paciente desativado.');
      await this.load();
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

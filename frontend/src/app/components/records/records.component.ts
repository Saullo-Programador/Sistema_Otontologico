import { CommonModule } from '@angular/common';
import { Component, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../services/api.service';

interface Condition {
  value: string;
  label: string;
}

const CONDITIONS: Condition[] = [
  { value: 'saudavel', label: 'Saudável' },
  { value: 'carie', label: 'Cárie' },
  { value: 'restaurado', label: 'Restaurado' },
  { value: 'coroa', label: 'Coroa' },
  { value: 'implante', label: 'Implante' },
  { value: 'canal', label: 'Canal' },
  { value: 'selante', label: 'Selante' },
  { value: 'fratura', label: 'Fratura' },
  { value: 'ausente', label: 'Ausente' },
  { value: 'extraido', label: 'Extraído' },
];

const SURFACES = [
  { value: 'oclusal', label: 'Oclusal' },
  { value: 'mesial', label: 'Mesial' },
  { value: 'distal', label: 'Distal' },
  { value: 'vestibular', label: 'Vestibular' },
  { value: 'lingual', label: 'Lingual' },
];

const ANAMNESIS_CONDITIONS = [
  { key: 'diabetes', label: 'Diabetes' },
  { key: 'hipertensao', label: 'Hipertensão' },
  { key: 'cardiopatia', label: 'Cardiopatia' },
  { key: 'anticoagulante', label: 'Usa anticoagulante' },
  { key: 'gestante', label: 'Gestante' },
  { key: 'epilepsia', label: 'Epilepsia' },
  { key: 'fumante', label: 'Fumante' },
  { key: 'hepatite', label: 'Hepatite' },
  { key: 'hiv', label: 'HIV' },
  { key: 'cancer', label: 'Câncer' },
];

const QUADRANTS = [
  { label: 'Superior direito', teeth: ['18', '17', '16', '15', '14', '13', '12', '11'] },
  { label: 'Superior esquerdo', teeth: ['21', '22', '23', '24', '25', '26', '27', '28'] },
  { label: 'Inferior direito', teeth: ['48', '47', '46', '45', '44', '43', '42', '41'] },
  { label: 'Inferior esquerdo', teeth: ['31', '32', '33', '34', '35', '36', '37', '38'] },
];

function emptyRecordForm(): any {
  return { dentist: '', teethText: '', procedureIds: [], text: '' };
}

function emptyAnamnesis(): any {
  return {
    allergies: '',
    medications: '',
    surgeries: '',
    familyHistory: '',
    observations: '',
    conditions: {},
  };
}

@Component({
  selector: 'app-records',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="card">
      <div class="toolbar">
        <div>
          <h2>Prontuário</h2>
          <p class="hint">Selecione um paciente para ver evoluções e odontograma.</p>
        </div>
        <div class="toolbar-actions">
          <input
            class="search-input"
            type="search"
            placeholder="Buscar paciente por nome ou telefone"
            [(ngModel)]="patientFilter"
            (ngModelChange)="onFilterChange()"
          />
          <button class="btn" type="button" (click)="loadPatients()">Atualizar</button>
        </div>
      </div>

      <p class="empty" *ngIf="patientsLoading">Carregando pacientes...</p>
      <p class="empty" *ngIf="!patientsLoading && !patients.length">Nenhum paciente ativo encontrado.</p>
      <div class="patient-picker" *ngIf="!patientsLoading && patients.length">
        <button
          class="slot"
          type="button"
          *ngFor="let p of patients"
          [class.active]="p.id === selectedId"
          (click)="selectPatient(p)"
        >
          {{ p.name }}
        </button>
      </div>
    </div>

    <ng-container *ngIf="selectedId">
      <div class="card section-gap">
        <div class="toolbar">
          <div>
            <h2>{{ selected?.name }}</h2>
            <p class="hint">
              {{ selected?.phone }}
              <span *ngIf="selected?.insurance"> · {{ selected?.insurance }}</span>
              <span *ngIf="selected?.birthDate"> · Nasc. {{ selected?.birthDate }}</span>
            </p>
          </div>
          <button class="btn" type="button" (click)="clearSelection()">Trocar paciente</button>
        </div>
      </div>

      <div class="card section-gap">
        <div class="toolbar">
          <div>
            <h2>Anamnese</h2>
            <p class="hint">Histórico de saúde, alergias e condições relevantes para o atendimento.</p>
          </div>
          <button class="btn" type="button" (click)="loadAnamnesis()" [disabled]="anamnesisLoading">Atualizar</button>
        </div>

        <p class="empty" *ngIf="anamnesisLoading">Carregando anamnese...</p>
        <form *ngIf="!anamnesisLoading" (ngSubmit)="saveAnamnesis()">
          <div class="field">
            <span>Condições de saúde</span>
            <div class="check-list inline">
              <label class="check-item" *ngFor="let c of anamnesisConditions">
                <input type="checkbox" [checked]="hasCondition(c.key)" (change)="toggleCondition(c.key)" />
                {{ c.label }}
              </label>
            </div>
          </div>

          <div class="form-row">
            <label class="field">
              <span>Alergias</span>
              <input name="anamnesisAllergies" maxlength="2000" [(ngModel)]="anamnesis.allergies" placeholder="Medicamentos, látex, anestesia..." />
            </label>
            <label class="field">
              <span>Medicamentos em uso</span>
              <input name="anamnesisMedications" maxlength="2000" [(ngModel)]="anamnesis.medications" />
            </label>
          </div>

          <div class="form-row">
            <label class="field">
              <span>Cirurgias / internações</span>
              <input name="anamnesisSurgeries" maxlength="2000" [(ngModel)]="anamnesis.surgeries" />
            </label>
            <label class="field">
              <span>Histórico familiar</span>
              <input name="anamnesisFamily" maxlength="2000" [(ngModel)]="anamnesis.familyHistory" />
            </label>
          </div>

          <label class="field">
            <span>Observações</span>
            <textarea name="anamnesisObservations" rows="3" maxlength="4000" [(ngModel)]="anamnesis.observations"></textarea>
          </label>

          <div class="form-actions">
            <button class="btn primary" type="submit" [disabled]="anamnesisSaving">
              {{ anamnesisSaving ? 'Salvando...' : 'Salvar anamnese' }}
            </button>
            <span class="hint" *ngIf="anamnesisUpdatedAt">Atualizada em {{ fmt(anamnesisUpdatedAt) }}</span>
          </div>
        </form>
      </div>

      <div class="card section-gap">
        <div class="toolbar">
          <div>
            <h2>Odontograma</h2>
            <p class="hint">Clique em um dente para registrar a condição. Cada alteração é auditada.</p>
          </div>
        </div>

        <div class="odontogram">
          <div class="odontogram-quadrant" *ngFor="let quadrant of quadrants">
            <span class="odontogram-label">{{ quadrant.label }}</span>
            <div class="odontogram-teeth">
              <button
                class="tooth"
                type="button"
                *ngFor="let tooth of quadrant.teeth"
                [ngClass]="toothClass(tooth)"
                [title]="toothTitle(tooth)"
                (click)="selectTooth(tooth)"
              >
                <span class="tooth-number">{{ tooth }}</span>
              </button>
            </div>
          </div>
        </div>

        <div class="odontogram-legend">
          <span class="legend-item"><i class="dot-cond t-saudavel"></i>Saudável</span>
          <span class="legend-item"><i class="dot-cond t-carie"></i>Cárie</span>
          <span class="legend-item"><i class="dot-cond t-restaurado"></i>Restaurado</span>
          <span class="legend-item"><i class="dot-cond t-coroa"></i>Coroa/Implante</span>
          <span class="legend-item"><i class="dot-cond t-canal"></i>Canal</span>
          <span class="legend-item"><i class="dot-cond t-ausente"></i>Ausente/Extraído</span>
        </div>

        <div class="tooth-editor" *ngIf="toothOpen">
          <div class="toolbar">
            <div>
              <h3>Dente {{ toothForm.tooth }}</h3>
              <p class="hint">{{ conditionLabel(toothForm.condition) }}</p>
            </div>
            <button class="btn" type="button" (click)="toothOpen = false">Fechar</button>
          </div>

          <div class="form-row">
            <label class="field">
              <span>Condição</span>
              <select name="toothCondition" [(ngModel)]="toothForm.condition">
                <option *ngFor="let c of conditions" [value]="c.value">{{ c.label }}</option>
              </select>
            </label>
            <label class="field">
              <span>Observação do dente</span>
              <input name="toothNotes" maxlength="500" [(ngModel)]="toothForm.notes" />
            </label>
          </div>

          <div class="field">
            <span>Faces afetadas</span>
            <div class="check-list inline">
              <label class="check-item" *ngFor="let s of surfaces">
                <input
                  type="checkbox"
                  [checked]="hasSurface(s.value)"
                  (change)="toggleSurface(s.value)"
                />
                {{ s.label }}
              </label>
            </div>
          </div>

          <div class="form-actions">
            <button class="btn primary" type="button" [disabled]="toothSaving" (click)="saveTooth()">
              {{ toothSaving ? 'Salvando...' : 'Salvar dente' }}
            </button>
            <button class="btn" type="button" [disabled]="toothSaving" (click)="clearTooth()">
              Marcar como saudável
            </button>
          </div>
        </div>
      </div>

      <div class="card section-gap">
        <div class="toolbar">
          <div>
            <h2>Evoluções</h2>
            <p class="hint">Prontuário append-only: cada evolução é uma nova entrada auditável.</p>
          </div>
          <button class="btn primary" type="button" (click)="startRecord()">Nova evolução</button>
        </div>

        <form class="record-form section-gap" *ngIf="recordOpen" (ngSubmit)="saveRecord()">
          <div class="form-row">
            <label class="field">
              <span>Dentista</span>
              <input name="recordDentist" maxlength="120" [(ngModel)]="recordForm.dentist" />
            </label>
            <label class="field">
              <span>Dentes (ex: 26, 27)</span>
              <input name="recordTeeth" [(ngModel)]="recordForm.teethText" />
            </label>
          </div>

          <div class="field">
            <span>Procedimentos</span>
            <div class="check-list" *ngIf="procedures.length">
              <label class="check-item" *ngFor="let p of procedures">
                <input
                  type="checkbox"
                  [checked]="isProcedureSelected(p.id)"
                  (change)="toggleProcedure(p.id)"
                />
                {{ p.name }}
              </label>
            </div>
            <p class="hint" *ngIf="!procedures.length">Nenhum procedimento ativo cadastrado.</p>
          </div>

          <label class="field">
            <span>Evolução *</span>
            <textarea
              name="recordText"
              rows="4"
              maxlength="8000"
              [(ngModel)]="recordForm.text"
              placeholder="Descreva o atendimento, queixas, conduta e orientações."
              required
            ></textarea>
          </label>

          <div class="form-actions">
            <button class="btn primary" type="submit" [disabled]="recordSaving">
              {{ recordSaving ? 'Salvando...' : 'Salvar evolução' }}
            </button>
            <button class="btn" type="button" (click)="recordOpen = false">Cancelar</button>
          </div>
        </form>

        <p class="empty section-gap" *ngIf="recordsLoading">Carregando evoluções...</p>
        <p class="empty section-gap" *ngIf="!recordsLoading && !records.length">
          Nenhuma evolução registrada para este paciente.
        </p>

        <div class="timeline" *ngIf="!recordsLoading && records.length">
          <article class="timeline-item" *ngFor="let r of records">
            <div class="timeline-head">
              <strong>{{ r.dentist || 'Equipe' }}</strong>
              <span class="hint">{{ fmt(r.createdAt) }}</span>
            </div>
            <p class="timeline-text">{{ r.text }}</p>
            <div class="timeline-tags">
              <span class="tag info" *ngFor="let name of r.procedureNames">{{ name }}</span>
              <span class="tag muted" *ngFor="let t of r.teeth">Dente {{ t }}</span>
            </div>
          </article>
        </div>
      </div>
    </ng-container>
  `,
})
export class RecordsComponent implements OnInit {
  conditions = CONDITIONS;
  surfaces = SURFACES;
  quadrants = QUADRANTS;

  patients: any[] = [];
  patientsLoading = false;
  patientFilter = '';
  private filterTimer: any;

  selectedId = '';
  selected: any = null;
  odontogram: Record<string, any> = {};
  records: any[] = [];
  recordsLoading = false;
  procedures: any[] = [];

  toothOpen = false;
  toothSaving = false;
  toothForm: any = { tooth: '', condition: 'saudavel', notes: '', surfaces: [] };

  recordOpen = false;
  recordSaving = false;
  recordForm: any = emptyRecordForm();

  anamnesisConditions = ANAMNESIS_CONDITIONS;
  anamnesis: any = emptyAnamnesis();
  anamnesisLoading = false;
  anamnesisSaving = false;
  anamnesisUpdatedAt = '';

  constructor(private api: ApiService) {}

  ngOnInit(): void {
    this.loadPatients();
    this.loadProcedures();
  }

  fmt(iso: string): string {
    if (!iso) return '-';
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '-';
    return date.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
  }

  conditionLabel(value: string): string {
    return CONDITIONS.find((c) => c.value === value)?.label || 'Saudável';
  }

  onFilterChange(): void {
    clearTimeout(this.filterTimer);
    this.filterTimer = setTimeout(() => this.loadPatients(), 250);
  }

  async loadPatients(): Promise<void> {
    this.patientsLoading = true;
    try {
      const data = await this.api.get<any>(
        `/api/patients?status=active&q=${encodeURIComponent(this.patientFilter)}`,
      );
      this.patients = data.patients || [];
    } catch (error: any) {
      this.patients = [];
      this.showToast(error.message, 'error');
    } finally {
      this.patientsLoading = false;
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

  async selectPatient(patient: any): Promise<void> {
    this.selectedId = patient.id;
    this.selected = patient;
    this.toothOpen = false;
    this.recordOpen = false;
    await Promise.allSettled([this.loadAnamnesis(), this.loadOdontogram(), this.loadRecords()]);
  }

  clearSelection(): void {
    this.selectedId = '';
    this.selected = null;
    this.odontogram = {};
    this.records = [];
    this.toothOpen = false;
    this.recordOpen = false;
    this.anamnesis = emptyAnamnesis();
    this.anamnesisUpdatedAt = '';
  }

  async loadAnamnesis(): Promise<void> {
    if (!this.selectedId) return;
    this.anamnesisLoading = true;
    try {
      const data = await this.api.get<any>(`/api/patients/${this.selectedId}/anamnesis`);
      this.anamnesis = { ...emptyAnamnesis(), ...(data.anamnesis || {}) };
      this.anamnesis.conditions = { ...(data.anamnesis?.conditions || {}) };
      this.anamnesisUpdatedAt = data.anamnesis?.updatedAt || '';
    } catch (error: any) {
      this.anamnesis = emptyAnamnesis();
      this.anamnesisUpdatedAt = '';
      this.showToast(error.message, 'error');
    } finally {
      this.anamnesisLoading = false;
    }
  }

  hasCondition(key: string): boolean {
    return Boolean(this.anamnesis.conditions?.[key]);
  }

  toggleCondition(key: string): void {
    this.anamnesis.conditions = { ...(this.anamnesis.conditions || {}), [key]: !this.hasCondition(key) };
  }

  async saveAnamnesis(): Promise<void> {
    if (!this.selectedId) return;
    this.anamnesisSaving = true;
    try {
      const data = await this.api.put<any>(`/api/patients/${this.selectedId}/anamnesis`, {
        allergies: this.anamnesis.allergies,
        medications: this.anamnesis.medications,
        surgeries: this.anamnesis.surgeries,
        familyHistory: this.anamnesis.familyHistory,
        observations: this.anamnesis.observations,
        conditions: this.anamnesis.conditions,
      });
      this.anamnesis = { ...emptyAnamnesis(), ...(data.anamnesis || {}) };
      this.anamnesis.conditions = { ...(data.anamnesis?.conditions || {}) };
      this.anamnesisUpdatedAt = data.anamnesis?.updatedAt || '';
      this.showToast('Anamnese salva.');
    } catch (error: any) {
      this.showToast(error.message, 'error');
    } finally {
      this.anamnesisSaving = false;
    }
  }

  async loadOdontogram(): Promise<void> {
    if (!this.selectedId) return;
    try {
      const data = await this.api.get<any>(`/api/patients/${this.selectedId}/odontogram`);
      this.odontogram = data.odontogram || {};
    } catch (error: any) {
      this.odontogram = {};
      this.showToast(error.message, 'error');
    }
  }

  async loadRecords(): Promise<void> {
    if (!this.selectedId) return;
    this.recordsLoading = true;
    try {
      const data = await this.api.get<any>(`/api/records?patientId=${this.selectedId}`);
      this.records = data.records || [];
    } catch (error: any) {
      this.records = [];
      this.showToast(error.message, 'error');
    } finally {
      this.recordsLoading = false;
    }
  }

  toothState(tooth: string): any {
    return this.odontogram[tooth] || null;
  }

  toothClass(tooth: string): string {
    const condition = this.toothState(tooth)?.condition || 'saudavel';
    return `t-${condition}`;
  }

  toothTitle(tooth: string): string {
    const state = this.toothState(tooth);
    if (!state?.condition) return `Dente ${tooth}: saudável`;
    const extra = state.notes ? ` — ${state.notes}` : '';
    return `Dente ${tooth}: ${this.conditionLabel(state.condition)}${extra}`;
  }

  selectTooth(tooth: string): void {
    const state = this.toothState(tooth) || {};
    this.toothForm = {
      tooth,
      condition: state.condition || 'saudavel',
      notes: state.notes || '',
      surfaces: Array.isArray(state.surfaces) ? [...state.surfaces] : [],
    };
    this.toothOpen = true;
  }

  hasSurface(surface: string): boolean {
    return this.toothForm.surfaces.includes(surface);
  }

  toggleSurface(surface: string): void {
    if (this.hasSurface(surface)) {
      this.toothForm.surfaces = this.toothForm.surfaces.filter((s: string) => s !== surface);
    } else {
      this.toothForm.surfaces = [...this.toothForm.surfaces, surface];
    }
  }

  async saveTooth(): Promise<void> {
    if (!this.selectedId || !this.toothForm.tooth) return;
    this.toothSaving = true;
    try {
      const data = await this.api.put<any>(
        `/api/patients/${this.selectedId}/odontogram/${this.toothForm.tooth}`,
        {
          condition: this.toothForm.condition,
          surfaces: this.toothForm.surfaces,
          notes: this.toothForm.notes,
        },
      );
      this.odontogram = { ...this.odontogram, [this.toothForm.tooth]: data.state };
      this.showToast(`Dente ${this.toothForm.tooth} atualizado.`);
    } catch (error: any) {
      this.showToast(error.message, 'error');
    } finally {
      this.toothSaving = false;
    }
  }

  async clearTooth(): Promise<void> {
    if (!this.selectedId || !this.toothForm.tooth) return;
    this.toothSaving = true;
    try {
      const data = await this.api.delete<any>(
        `/api/patients/${this.selectedId}/odontogram/${this.toothForm.tooth}`,
      );
      this.odontogram = { ...this.odontogram, [this.toothForm.tooth]: data.state };
      this.toothForm = {
        tooth: this.toothForm.tooth,
        condition: 'saudavel',
        notes: '',
        surfaces: [],
      };
      this.showToast(`Dente ${this.toothForm.tooth} marcado como saudável.`);
    } catch (error: any) {
      this.showToast(error.message, 'error');
    } finally {
      this.toothSaving = false;
    }
  }

  startRecord(): void {
    this.recordForm = emptyRecordForm();
    this.recordOpen = true;
  }

  isProcedureSelected(id: string): boolean {
    return this.recordForm.procedureIds.includes(id);
  }

  toggleProcedure(id: string): void {
    if (this.isProcedureSelected(id)) {
      this.recordForm.procedureIds = this.recordForm.procedureIds.filter((item: string) => item !== id);
    } else {
      this.recordForm.procedureIds = [...this.recordForm.procedureIds, id];
    }
  }

  async saveRecord(): Promise<void> {
    const text = String(this.recordForm.text || '').trim();
    if (!text) {
      this.showToast('Descreva a evolução antes de salvar.', 'error');
      return;
    }
    this.recordSaving = true;
    try {
      const teeth = String(this.recordForm.teethText || '')
        .split(/[\s,]+/)
        .map((tooth) => tooth.trim())
        .filter(Boolean);
      await this.api.post('/api/records', {
        patientId: this.selectedId,
        dentist: this.recordForm.dentist,
        text,
        teeth,
        procedureIds: this.recordForm.procedureIds,
      });
      this.showToast('Evolução registrada.');
      this.recordOpen = false;
      this.recordForm = emptyRecordForm();
      await this.loadRecords();
    } catch (error: any) {
      this.showToast(error.message, 'error');
    } finally {
      this.recordSaving = false;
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

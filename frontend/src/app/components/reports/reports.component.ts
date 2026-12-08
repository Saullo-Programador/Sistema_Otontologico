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

const STATUS_LABEL: Record<string, string> = {
  agendado: 'Agendado',
  confirmado: 'Confirmado',
  atendido: 'Atendido',
  faltou: 'Faltou',
  cancelado: 'Cancelado',
  reagendado: 'Reagendado',
};

@Component({
  selector: 'app-reports',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="card">
      <div class="toolbar">
        <div>
          <h2>Relatórios e indicadores</h2>
          <p class="hint">Produção, comparecimento e movimentação da clínica no período.</p>
        </div>
        <div class="agenda-date">
          <label class="field compact">
            <span>De</span>
            <input type="date" [(ngModel)]="from" />
          </label>
          <label class="field compact">
            <span>Até</span>
            <input type="date" [(ngModel)]="to" />
          </label>
          <button class="btn" type="button" (click)="setRange(7)">7 dias</button>
          <button class="btn" type="button" (click)="setRange(30)">30 dias</button>
          <button class="btn primary" type="button" [disabled]="loading" (click)="load()">
            {{ loading ? 'Carregando...' : 'Atualizar' }}
          </button>
        </div>
      </div>

      <p class="empty" *ngIf="errorMessage">{{ errorMessage }}</p>
      <p class="empty" *ngIf="loading">Calculando indicadores...</p>

      <ng-container *ngIf="summary && !loading">
        <div class="grid cols-4 section-gap">
          <div class="stat">
            <div class="stat-label">Consultas no período</div>
            <div class="stat-value">{{ summary.appointments.total }}</div>
            <div class="hint">{{ summary.appointments.scheduled }} ainda por vir</div>
          </div>
          <div class="stat">
            <div class="stat-label">Taxa de comparecimento</div>
            <div class="stat-value">{{ summary.appointments.attendanceRate }}%</div>
            <div class="hint">
              {{ summary.appointments.attended }} atendida(s) · {{ summary.appointments.noShow }} falta(s)
            </div>
          </div>
          <div class="stat">
            <div class="stat-label">Receita realizada</div>
            <div class="stat-value">{{ money(summary.production.revenue) }}</div>
            <div class="hint">Ticket médio {{ money(summary.production.averageTicket) }}</div>
          </div>
          <div class="stat">
            <div class="stat-label">Cancelamentos</div>
            <div class="stat-value">{{ summary.appointments.cancelRate }}%</div>
            <div class="hint">{{ summary.appointments.canceled }} cancelada(s)</div>
          </div>
        </div>

        <div class="grid cols-4 section-gap">
          <div class="stat">
            <div class="stat-label">Pacientes ativos</div>
            <div class="stat-value">{{ summary.patients.active }}</div>
            <div class="hint">{{ summary.patients.newInPeriod }} novo(s) no período</div>
          </div>
          <div class="stat">
            <div class="stat-label">Origem das consultas</div>
            <div class="stat-value">{{ summary.sources.ia }} IA</div>
            <div class="hint">{{ summary.sources.painel }} pelo painel</div>
          </div>
          <div class="stat">
            <div class="stat-label">Lista de espera</div>
            <div class="stat-value">{{ summary.waitlist.open }}</div>
            <div class="hint">{{ summary.waitlist.total }} no total</div>
          </div>
          <div class="stat">
            <div class="stat-label">Recalls pendentes</div>
            <div class="stat-value">{{ summary.recalls.pending }}</div>
            <div class="hint">{{ summary.recalls.total }} no total</div>
          </div>
        </div>

        <div class="card section-gap">
          <div class="toolbar">
            <div>
              <h3>Consultas por dia</h3>
              <p class="hint">Barra clara: total agendado · barra cheia: atendidas.</p>
            </div>
          </div>
          <div class="chart" *ngIf="summary.series.length">
            <div class="chart-col" *ngFor="let day of summary.series" [title]="dayTitle(day)">
              <div class="chart-bars">
                <span class="chart-bar total" [style.height.%]="barHeight(day.total)"></span>
                <span class="chart-bar attended" [style.height.%]="barHeight(day.attended)"></span>
              </div>
              <span class="chart-label">{{ shortDate(day.date) }}</span>
            </div>
          </div>
          <p class="empty" *ngIf="!summary.series.length">Sem dados no período.</p>
        </div>

        <div class="grid cols-2 section-gap">
          <div class="card">
            <h3>Consultas por status</h3>
            <table class="table section-gap">
              <tbody>
                <tr *ngFor="let status of statusKeys">
                  <td>{{ statusLabel(status) }}</td>
                  <td class="right"><strong>{{ summary.appointments.byStatus[status] || 0 }}</strong></td>
                </tr>
              </tbody>
            </table>
          </div>

          <div class="card">
            <h3>Produção por dentista</h3>
            <p class="empty" *ngIf="!summary.production.byDentist.length">Sem atendimentos no período.</p>
            <table class="table section-gap" *ngIf="summary.production.byDentist.length">
              <thead>
                <tr><th>Dentista</th><th>Atendimentos</th><th>Receita</th></tr>
              </thead>
              <tbody>
                <tr *ngFor="let item of summary.production.byDentist">
                  <td>{{ item.name }}</td>
                  <td>{{ item.count }}</td>
                  <td>{{ money(item.total) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div class="card section-gap">
          <h3>Produção por procedimento</h3>
          <p class="empty" *ngIf="!summary.production.byProcedure.length">Sem atendimentos no período.</p>
          <table class="table section-gap" *ngIf="summary.production.byProcedure.length">
            <thead>
              <tr><th>Procedimento</th><th>Atendimentos</th><th>Receita</th></tr>
            </thead>
            <tbody>
              <tr *ngFor="let item of summary.production.byProcedure">
                <td>{{ item.name }}</td>
                <td>{{ item.count }}</td>
                <td>{{ money(item.total) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </ng-container>
    </div>
  `,
})
export class ReportsComponent implements OnInit {
  from = '';
  to = '';
  summary: any = null;
  loading = false;
  errorMessage = '';
  statusKeys = ['agendado', 'confirmado', 'atendido', 'faltou', 'cancelado', 'reagendado'];

  constructor(private api: ApiService) {}

  ngOnInit(): void {
    this.setRange(30);
  }

  setRange(days: number): void {
    const today = new Date();
    const start = new Date(today.getTime() - (days - 1) * 86_400_000);
    this.from = dateKey(start);
    this.to = dateKey(today);
    this.load();
  }

  async load(): Promise<void> {
    this.loading = true;
    this.errorMessage = '';
    try {
      this.summary = await this.api.get<any>(
        `/api/reports/summary?from=${encodeURIComponent(this.from)}&to=${encodeURIComponent(this.to)}`,
      );
    } catch (error: any) {
      this.summary = null;
      this.errorMessage = error.message;
    } finally {
      this.loading = false;
    }
  }

  get maxSeries(): number {
    const list = this.summary?.series || [];
    return Math.max(1, ...list.map((item: any) => Number(item.total) || 0));
  }

  barHeight(value: number): number {
    return Math.round(((Number(value) || 0) / this.maxSeries) * 100);
  }

  statusLabel(status: string): string {
    return STATUS_LABEL[status] || status;
  }

  shortDate(value: string): string {
    const [, month, day] = String(value).split('-');
    if (!month || !day) return value;
    return `${day}/${month}`;
  }

  dayTitle(day: any): string {
    return `${this.shortDate(day.date)}: ${day.total} consulta(s), ${day.attended} atendida(s), ${day.noShow} falta(s)`;
  }

  money(value: number): string {
    return Number(value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }
}

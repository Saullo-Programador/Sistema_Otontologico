import { CommonModule } from '@angular/common';
import { Component, Input } from '@angular/core';

const COPY: Record<string, [string, string]> = {
  agenda: ['Agenda', 'A agenda visual entra na Fase 3. A base do sistema já está pronta para receber consultas, dentistas e horários.'],
  pacientes: ['Pacientes', 'O cadastro de pacientes entra na Fase 3. O vínculo por telefone será usado pelo atendimento do WhatsApp.'],
  prontuario: ['Prontuário e odontograma', 'O prontuário clínico e o odontograma entram na Fase 4, com evolução append-only e anexos.'],
  relatorios: ['Relatórios', 'Os indicadores da clínica entram na Fase 6 (consultas, faltas, retornos e desempenho).'],
};

@Component({
  selector: 'app-placeholder',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="card placeholder-card">
      <h2>{{ title }}</h2>
      <p class="hint">{{ text }}</p>
      <span class="tag">Em breve</span>
    </div>
  `,
})
export class PlaceholderComponent {
  @Input() view = '';
  get title() { return COPY[this.view]?.[0] || this.view; }
  get text() { return COPY[this.view]?.[1] || ''; }
}

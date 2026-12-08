import { Injectable } from '@angular/core';

export type ViewName = 'atendimento' | 'agenda' | 'pacientes' | 'prontuario' | 'followup' | 'relatorios' | 'configuracoes';

export interface AppStateData {
  settings: any;
  stats: any;
  backups: any[];
  conversations: any;
}

@Injectable({ providedIn: 'root' })
export class AppStateService {
  view: ViewName = 'atendimento';
  settings: any = null;
  stats: any = null;
  backups: any[] = [];
  conversations: any = null;
  locked = true;
  setupMode = false;
  gateMessage = 'Informe o PIN para abrir o painel.';
  idleMinutes = 30;

  readonly titles: Record<ViewName, [string, string]> = {
    atendimento: ['Atendimento', 'Visão geral da clínica'],
    agenda: ['Agenda', 'Consultas por dia, dentista e cadeira'],
    pacientes: ['Pacientes', 'Fichas e vínculo com o WhatsApp'],
    prontuario: ['Prontuário', 'Evolução e odontograma'],
    followup: ['Lembretes', 'Lembretes, lista de espera e recall'],
    relatorios: ['Relatórios', 'Indicadores da clínica'],
    configuracoes: ['Configurações', 'Clínica, PIN, backup e auditoria'],
  };

  get title() {
    return this.titles[this.view][0];
  }
  get subtitle() {
    return this.titles[this.view][1];
  }
}

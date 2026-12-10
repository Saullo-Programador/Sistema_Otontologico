import { Injectable } from '@angular/core';

export type ViewName = 'atendimento' | 'agenda' | 'pacientes' | 'prontuario' | 'followup' | 'relatorios' | 'configuracoes';
export type PanelMode = 'recepcao' | 'dentista';

export interface AppStateData {
  settings: any;
  stats: any;
  backups: any[];
  conversations: any;
}

const VIEWS_BY_MODE: Record<PanelMode, ViewName[]> = {
  recepcao: ['atendimento', 'agenda', 'pacientes', 'followup', 'relatorios', 'configuracoes'],
  dentista: ['agenda', 'pacientes', 'prontuario', 'configuracoes'],
};

export const DEFAULT_VIEW_BY_MODE: Record<PanelMode, ViewName> = {
  recepcao: 'atendimento',
  dentista: 'agenda',
};

@Injectable({ providedIn: 'root' })
export class AppStateService {
  view: ViewName = 'atendimento';
  mode: PanelMode = 'recepcao';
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
    prontuario: ['Prontuário', 'Anamnese, evolução e odontograma'],
    followup: ['Lembretes', 'Lembretes, lista de espera e recall'],
    relatorios: ['Relatórios', 'Indicadores da clínica'],
    configuracoes: ['Configurações', 'Clínica, PIN, backup e auditoria'],
  };

  constructor() {
    this.mode = this.storedMode();
    if (!this.canView(this.view)) this.view = DEFAULT_VIEW_BY_MODE[this.mode];
  }

  get title() {
    return this.titles[this.view][0];
  }
  get subtitle() {
    return this.titles[this.view][1];
  }

  get modeLabel(): string {
    return this.mode === 'dentista' ? 'Dentista' : 'Recepção';
  }

  canView(view: ViewName): boolean {
    return (VIEWS_BY_MODE[this.mode] || []).includes(view);
  }

  setMode(mode: PanelMode): void {
    this.mode = mode === 'dentista' ? 'dentista' : 'recepcao';
    try {
      localStorage.setItem('so_panel_mode', this.mode);
    } catch {
      /* armazenamento indisponivel */
    }
    if (!this.canView(this.view)) this.view = DEFAULT_VIEW_BY_MODE[this.mode];
  }

  private storedMode(): PanelMode {
    try {
      return localStorage.getItem('so_panel_mode') === 'dentista' ? 'dentista' : 'recepcao';
    } catch {
      return 'recepcao';
    }
  }
}

import { CommonModule } from '@angular/common';
import { Component, HostListener, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from './services/api.service';
import { SocketService } from './services/socket.service';
import { AppStateService, DEFAULT_VIEW_BY_MODE, PanelMode, ViewName } from './services/app-state.service';
import { AtendimentoComponent } from './components/atendimento/atendimento.component';
import { SettingsComponent } from './components/settings/settings.component';
import { PlaceholderComponent } from './components/placeholder/placeholder.component';
import { PatientsComponent } from './components/patients/patients.component';
import { AgendaComponent } from './components/agenda/agenda.component';
import { RecordsComponent } from './components/records/records.component';
import { FollowUpComponent } from './components/followup/followup.component';
import { ReportsComponent } from './components/reports/reports.component';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    AtendimentoComponent,
    SettingsComponent,
    PlaceholderComponent,
    PatientsComponent,
    AgendaComponent,
    RecordsComponent,
    FollowUpComponent,
    ReportsComponent,
  ],
  template: `
  <div class="gate" *ngIf="state.locked">
    <form class="gate-card" (ngSubmit)="submitGate()" autocomplete="off">
      <div class="gate-brand">
        <span class="brand-mark" aria-hidden="true">
          <svg class="icon" color="#fff" viewBox="0 0 24 24"><path d="M12 3c3 0 4 2 6 2s3-1 3 2c0 5-2 14-5 14-2 0-2-4-4-4s-2 4-4 4C5 21 3 12 3 7c0-3 1-2 3-2s3-2 6-2Z"/></svg>
        </span>
        <div>
          <strong>Sistema Odontológico</strong>
          <span>{{ state.setupMode ? 'Primeiro acesso: crie o PIN' : 'Painel protegido por PIN' }}</span>
        </div>
      </div>
      <p class="gate-message">{{ state.gateMessage }}</p>
      <label class="field">
        <span>{{ state.setupMode ? 'Novo PIN' : 'PIN' }}</span>
        <input type="password" inputmode="numeric" pattern="\\d*" maxlength="6" name="pin" [(ngModel)]="pin" required />
      </label>
      <label class="field" *ngIf="state.setupMode">
        <span>Confirme o PIN</span>
        <input type="password" inputmode="numeric" pattern="\\d*" maxlength="6" name="pinConfirm" [(ngModel)]="pinConfirm" [required]="state.setupMode" />
      </label>
      <button type="submit" class="btn primary" [disabled]="gateSubmitting">{{ state.setupMode ? 'Criar PIN e entrar' : 'Entrar' }}</button>
      <small class="gate-hint">PIN de 4 a 6 dígitos. Sem cadastro de usuários: o acesso é desta máquina.</small>
    </form>
  </div>

  <div class="app" *ngIf="!state.locked">
    <aside class="sidebar">
      <div class="brand">
        <span class="brand-mark" aria-hidden="true">
          <svg class="icon" viewBox="0 0 24 24"><path d="M12 3c3 0 4 2 6 2s3-1 3 2c0 5-2 14-5 14-2 0-2-4-4-4s-2 4-4 4C5 21 3 12 3 7c0-3 1-2 3-2s3-2 6-2Z"/></svg>
        </span>
        <div class="brand-text">
          <strong>{{ state.settings?.clinicName || 'Clínica Odontológica' }}</strong>
          <span>Sistema local</span>
        </div>
      </div>

      <div class="mode-switch" role="group" aria-label="Perfil de acesso">
        <button type="button" [class.active]="state.mode==='recepcao'" (click)="setMode('recepcao')">Recepção</button>
        <button type="button" [class.active]="state.mode==='dentista'" (click)="setMode('dentista')">Dentista</button>
      </div>

      <nav class="nav" aria-label="Menu principal">
        <button class="nav-item" *ngIf="state.canView('atendimento')" [class.active]="state.view==='atendimento'" (click)="navigate('atendimento')">
          <svg class="icon" viewBox="0 0 24 24"><path d="M21 11.5a8.4 8.4 0 0 1-9 8.4 8.7 8.7 0 0 1-3.9-.9L3 21l1.9-5.1A8.4 8.4 0 0 1 3.6 11.5a8.4 8.4 0 0 1 8.4-8.4 8.4 8.4 0 0 1 9 8.4Z"/></svg>
          Atendimento
        </button>
        <button class="nav-item" [class.active]="state.view==='agenda'" (click)="navigate('agenda')">
          <svg class="icon" viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 11h18"/></svg>
          Agenda
        </button>
        <button class="nav-item" [class.active]="state.view==='pacientes'" (click)="navigate('pacientes')">
          <svg class="icon" viewBox="0 0 24 24"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.9"/></svg>
          Pacientes
        </button>
        <button class="nav-item" *ngIf="state.canView('prontuario')" [class.active]="state.view==='prontuario'" (click)="navigate('prontuario')">
          <svg class="icon" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6M9 13h6M9 17h6"/></svg>
          Prontuário
        </button>
        <button class="nav-item" *ngIf="state.canView('followup')" [class.active]="state.view==='followup'" (click)="navigate('followup')">
          <svg class="icon" viewBox="0 0 24 24"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/></svg>
          Lembretes
        </button>
        <button class="nav-item" *ngIf="state.canView('relatorios')" [class.active]="state.view==='relatorios'" (click)="navigate('relatorios')">
          <svg class="icon" viewBox="0 0 24 24"><path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 4-6"/></svg>
          Relatórios
        </button>
        <button class="nav-item" [class.active]="state.view==='configuracoes'" (click)="navigate('configuracoes')">
          <svg class="icon" viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"/></svg>
          Configurações
        </button>
      </nav>

      <div class="sidebar-foot">
        <div class="side-status"><span class="dot ok"></span><span>Servidor local</span></div>
        <small>Dados salvos nesta máquina</small>
      </div>
    </aside>

    <main class="main">
      <header class="topbar">
        <div class="page-heading">
          <h1>{{ state.title }}</h1>
          <p>{{ state.subtitle }}</p>
        </div>
        <div class="topbar-actions">
          <span class="pill">{{ clock }}</span>
          <button class="icon-btn" type="button" title="Alternar tema" aria-label="Alternar tema" (click)="toggleTheme()">
            <svg class="icon" viewBox="0 0 24 24"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z"/></svg>
          </button>
          <button class="icon-btn" type="button" title="Bloquear painel" aria-label="Bloquear painel" (click)="lock()">
            <svg class="icon" viewBox="0 0 24 24"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>
          </button>
        </div>
      </header>

      <section class="views">
        <div class="view" [class.active]="state.view === 'atendimento'">
          <app-atendimento *ngIf="!state.locked"></app-atendimento>
        </div>
        <div class="view" [class.active]="state.view === 'agenda'">
          <app-agenda *ngIf="state.view==='agenda'"></app-agenda>
        </div>
        <div class="view" [class.active]="state.view === 'pacientes'">
          <app-patients *ngIf="state.view==='pacientes'"></app-patients>
        </div>
        <div class="view" [class.active]="state.view === 'prontuario'">
          <app-records *ngIf="state.view==='prontuario'"></app-records>
        </div>
        <div class="view" [class.active]="state.view === 'followup'">
          <app-followup *ngIf="state.view==='followup'"></app-followup>
        </div>
        <div class="view" [class.active]="state.view === 'relatorios'">
          <app-reports *ngIf="state.view==='relatorios'"></app-reports>
        </div>
        <div class="view" [class.active]="state.view === 'configuracoes'">
          <app-settings *ngIf="state.view==='configuracoes'" (saved)="onSettingsSaved()"></app-settings>
        </div>
      </section>
    </main>
  </div>

  <div class="toast" [class.error]="toastType==='error'" [hidden]="!toastMessage">{{ toastMessage }}</div>
  `,
})
export class AppComponent implements OnInit {
  pin = '';
  pinConfirm = '';
  gateSubmitting = false;
  clock = '';
  toastMessage = '';
  toastType: 'ok' | 'error' = 'ok';
  private toastTimer: any;
  private idleTimer: any;
  private clockTimer: any;

  constructor(
    public state: AppStateService,
    private api: ApiService,
    private socket: SocketService,
  ) {}

  ngOnInit(): void {
    this.applyTheme(this.storedTheme());
    this.startClock();
    this.api.onUnauthorized = () => {
      if (!this.state.locked) this.lock('Sessão expirada. Informe o PIN.');
    };

    const view = location.hash.replace('#', '') as ViewName;
    if (['atendimento', 'agenda', 'pacientes', 'prontuario', 'followup', 'relatorios', 'configuracoes'].includes(view) && this.state.canView(view)) {
      this.state.view = view;
    }

    this.api
      .get<any>('/api/session')
      .then((session) => {
        if (session.authenticated) {
          void this.openPanel();
        } else {
          this.showGate(session);
        }
      })
      .catch(() => {
        this.showGate({ configured: true });
        this.state.gateMessage = 'Não foi possível falar com o servidor local. Verifique se o sistema está aberto.';
      });
  }

  @HostListener('document:mousemove')
  @HostListener('document:keydown')
  @HostListener('document:click')
  @HostListener('document:touchstart')
  resetIdle(): void {
    clearTimeout(this.idleTimer);
    if (this.state.locked) return;
    this.idleTimer = setTimeout(() => this.lock('Painel bloqueado por inatividade. Informe o PIN.'), this.state.idleMinutes * 60 * 1000);
  }

  navigate(view: ViewName): void {
    this.state.view = view;
    location.hash = view;
    this.loadState().catch(() => {});
    this.resetIdle();
  }

  setMode(mode: PanelMode): void {
    this.state.setMode(mode);
    if (!this.state.canView(this.state.view)) {
      this.navigate(DEFAULT_VIEW_BY_MODE[this.state.mode]);
      return;
    }
    this.loadState().catch(() => {});
  }

  toggleTheme(): void {
    const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
    this.applyTheme(next);
  }

  applyTheme(theme: string): void {
    const t = theme === 'light' ? 'light' : 'dark';
    document.documentElement.dataset.theme = t;
    localStorage.setItem('so_theme', t);
  }

  storedTheme(): string {
    return localStorage.getItem('so_theme') === 'light' ? 'light' : 'dark';
  }

  showToast(message: string, type: 'ok' | 'error' = 'ok'): void {
    this.toastMessage = message;
    this.toastType = type;
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => (this.toastMessage = ''), 4000);
  }

  async submitGate(): Promise<void> {
    const pin = this.pin.trim();
    if (this.state.setupMode && pin !== this.pinConfirm.trim()) {
      this.state.gateMessage = 'A confirmação do PIN não confere.';
      return;
    }
    this.gateSubmitting = true;
    try {
      if (this.state.setupMode) {
        const result = await this.api.post<any>('/api/session/setup', { pin });
        this.state.idleMinutes = result.idleMinutes || this.state.idleMinutes;
        await this.openPanel();
        this.showToast('PIN criado. Painel liberado.');
      } else {
        const result = await this.api.post<any>('/api/session/login', { pin });
        this.state.idleMinutes = result.idleMinutes || this.state.idleMinutes;
        await this.openPanel();
      }
    } catch (error: any) {
      this.state.gateMessage = error.message;
      this.pin = '';
    } finally {
      this.gateSubmitting = false;
    }
  }

  private showGate(session: any): void {
    this.state.locked = true;
    this.state.setupMode = !session.configured;
    this.pin = '';
    this.pinConfirm = '';
    this.state.gateMessage = this.state.setupMode
      ? 'Defina um PIN de 4 a 6 dígitos para proteger este computador.'
      : 'Informe o PIN para abrir o painel.';
    clearTimeout(this.idleTimer);
  }

  async openPanel(): Promise<void> {
    this.state.locked = false;
    await this.loadState();
    if (!this.state.canView(this.state.view)) {
      this.state.view = DEFAULT_VIEW_BY_MODE[this.state.mode];
      location.hash = this.state.view;
    }
    this.connectSocket();
    this.resetIdle();
  }

  async loadState(): Promise<void> {
    const data = await this.api.get<any>('/api/state');
    this.state.settings = data.settings;
    this.state.stats = data.stats;
    this.state.backups = data.backups || [];
    this.state.conversations = data.conversations || null;
    this.state.idleMinutes = Number(data.settings?.sessionIdleMinutes) || 30;
    document.documentElement.dataset.theme = data.settings?.theme === 'light' ? 'light' : this.storedTheme();
  }

  connectSocket(): void {
    this.socket.connect({
      'connect_error': (err: any) => {
        if (!this.state.locked) console.warn('[socket]', err?.message || err);
      },
      'stats': (stats: any) => {
        this.state.stats = stats;
      },
      'conversations:stats': (stats: any) => {
        this.state.conversations = stats;
      },
    });
  }

  lock(reason = ''): void {
    if (this.state.locked) return;
    this.state.locked = true;
    this.socket.disconnect();
    this.api.post('/api/session/logout').catch(() => {});
    const configured = Boolean(this.state.settings?.pinSet ?? true);
    this.showGate({ configured });
    if (reason) this.state.gateMessage = reason;
  }

  onSettingsSaved(): void {
    this.loadState().catch(() => {});
  }

  private startClock(): void {
    const render = () => {
      const now = new Date();
      this.clock = now.toLocaleDateString('pt-BR') + ' ' + now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    };
    render();
    this.clockTimer = setInterval(render, 30000);
  }
}

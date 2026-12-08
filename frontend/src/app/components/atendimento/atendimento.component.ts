import { CommonModule } from '@angular/common';
import { Component, OnDestroy, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../services/api.service';
import { AppStateService } from '../../services/app-state.service';
import { SocketService } from '../../services/socket.service';

const STATUS_LABEL: Record<string, string> = {
  disconnected: 'Desconectado',
  connecting: 'Conectando…',
  qr: 'Aguardando leitura do QR Code',
  connected: 'Conectado',
  disabled: 'WhatsApp desativado neste servidor',
};

@Component({
  selector: 'app-atendimento',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="grid cols-4">
      <div class="stat"><div class="stat-label">Pacientes</div><div class="stat-value">{{ stats.patients ?? '—' }}</div></div>
      <div class="stat"><div class="stat-label">Consultas hoje</div><div class="stat-value">{{ stats.appointmentsToday ?? '—' }}</div></div>
      <div class="stat"><div class="stat-label">Conversas abertas</div><div class="stat-value">{{ conversationsStats.conversations ?? stats.conversations ?? '—' }}</div></div>
      <div class="stat"><div class="stat-label">Aguardando humano</div><div class="stat-value">{{ conversationsStats.waitingHuman ?? 0 }}</div></div>
    </div>

    <div class="card wa-card">
      <div class="wa-head">
        <div>
          <h2>WhatsApp <span class="dot" [class.ok]="wa.status==='connected'" [class.bad]="wa.status && wa.status!=='connected' && wa.status!=='qr' && wa.status!=='connecting'"></span></h2>
          <p class="hint">{{ waStatusText }}</p>
        </div>
        <div class="wa-actions">
          <button class="btn" type="button" (click)="connectWhatsApp()" [disabled]="waConnecting" *ngIf="wa.status !== 'connected' && wa.status !== 'qr' && wa.status !== 'connecting'">Conectar</button>
          <button class="btn danger" type="button" (click)="logoutWhatsApp()" *ngIf="wa.status === 'connected'">Desconectar número</button>
        </div>
      </div>
      <div class="wa-qr" *ngIf="wa.status === 'qr' && wa.qr">
        <img [src]="wa.qr" alt="QR Code para conectar o WhatsApp" />
        <p class="hint">No celular da clínica: WhatsApp → Aparelhos conectados → Conectar aparelho.</p>
      </div>
      <p class="hint" *ngIf="wa.error">{{ wa.error }}</p>
    </div>

    <div class="card ai-card" *ngIf="showAiCard">
      <div class="wa-head">
        <div>
          <h2>Inteligência artificial</h2>
          <p class="hint">{{ aiStatusText }}</p>
        </div>
        <button class="btn" type="button" (click)="retryRecovery()">Reprocessar fila</button>
      </div>
    </div>

    <div class="chat-layout">
      <div class="card conv-panel">
        <div class="conv-head">
          <h2>Conversas</h2>
          <input type="search" placeholder="Buscar por nome ou telefone" autocomplete="off" [(ngModel)]="filter" (ngModelChange)="onFilterChange($event)" />
        </div>
        <div class="conv-list">
          <p class="empty" *ngIf="loadingConversations">Carregando conversas…</p>
          <p class="empty" *ngIf="!loadingConversations && !conversations.length">{{ filter ? 'Nenhuma conversa encontrada.' : 'Nenhuma conversa ainda. Conecte o WhatsApp para começar.' }}</p>
          <button class="conv-item" *ngFor="let item of conversations" [class.active]="item.id === selectedId" (click)="openConversation(item.id)" type="button">
            <span class="conv-avatar">{{ (item.patientName || item.name || item.phone || '?').slice(0,1).toUpperCase() }}</span>
            <span class="conv-body">
              <span class="conv-top">
                <strong>{{ item.patientName || item.name || item.phone }}</strong>
                <small>{{ item.lastMessageAt ? fmtDate(item.lastMessageAt) : '' }}</small>
              </span>
              <span class="conv-bottom">
                <span class="conv-preview">{{ item.lastMessageText || 'Sem mensagens' }}</span>
                <span class="tag warn" *ngIf="item.aiPaused">Humano</span>
                <span class="badge" *ngIf="item.unread">{{ item.unread }}</span>
              </span>
            </span>
          </button>
        </div>
      </div>

      <div class="card chat-panel">
        <div class="chat-head">
          <div class="chat-who">
            <strong>{{ selectedConversation ? (selectedConversation.patientName || selectedConversation.name || selectedConversation.phone || 'Conversa') : 'Selecione uma conversa' }}</strong>
            <span class="hint">{{ selectedConversation?.phone || '' }}</span>
            <span class="tag warn" *ngIf="selectedConversation?.aiPaused">{{ selectedConversation?.pauseReason || 'Humano no atendimento' }}</span>
          </div>
          <div class="chat-actions" *ngIf="selectedConversation">
            <button class="btn" type="button" (click)="changePause(true, 'Pausada pelo painel')" *ngIf="!selectedConversation?.aiPaused">Pausar IA</button>
            <button class="btn" type="button" (click)="changePause(false)" *ngIf="selectedConversation?.aiPaused">Devolver para IA</button>
            <button class="btn" type="button" (click)="transferConversation('Transferida pelo painel')">Transferir</button>
          </div>
        </div>
        <div class="chat-messages" #messagesBox>
          <p class="empty" *ngIf="!selectedConversation">As mensagens do WhatsApp aparecem aqui.</p>
          <p class="empty" *ngIf="selectedConversation && !messages.length">Nenhuma mensagem nesta conversa.</p>
          <ng-container *ngFor="let m of messages">
            <div class="msg-note" *ngIf="m.direction === 'system'">{{ m.text || '' }}</div>
            <div class="msg" [class.out]="m.direction === 'out'" [class.in]="m.direction !== 'out'" *ngIf="m.direction !== 'system'">
              <div class="msg-bubble"><span class="msg-media" *ngIf="m.media?.kind">[{{ m.media.kind }}]</span>{{ m.text || '' }}</div>
              <small>{{ fmtDate(m.at) }}</small>
            </div>
          </ng-container>
        </div>
        <form class="chat-form" (ngSubmit)="sendMessage()">
          <textarea rows="2" maxlength="4000" placeholder="Escreva uma mensagem para o paciente" [(ngModel)]="draft" name="draft" [disabled]="!selectedConversation"></textarea>
          <button class="btn primary" type="submit" [disabled]="!selectedConversation || sending">Enviar</button>
        </form>
      </div>
    </div>
  `,
})
export class AtendimentoComponent implements OnInit, OnDestroy {
  stats: any = {};
  conversationsStats: any = {};
  conversations: any[] = [];
  selectedId = '';
  selectedConversation: any = null;
  messages: any[] = [];
  filter = '';
  draft = '';
  wa: any = { status: 'disconnected', qr: null, me: null, error: null };
  ai: any = { configured: false, providers: [] };
  recoveryPending = 0;
  loadingConversations = true;
  sending = false;
  waConnecting = false;
  private filterTimer: any;
  private refreshTimer: any;
  private socketBound = false;
  private handlers: Record<string, any> = {};

  constructor(private api: ApiService, public state: AppStateService, private socket: SocketService) {}

  ngOnInit(): void {
    this.stats = this.state.stats || {};
    this.conversationsStats = this.state.conversations || {};
    this.bindSocket();
    this.refreshAll();
  }

  ngOnDestroy(): void {
    // listeners are on singleton socket; leave them (component stays mounted in our shell)
    clearTimeout(this.filterTimer);
    clearTimeout(this.refreshTimer);
  }

  get waStatusText(): string {
    const state = this.wa.status || 'disconnected';
    const me = this.wa.me?.name || this.wa.me?.number;
    if (state === 'connected') return `${STATUS_LABEL[state]}${me ? ` como ${me}` : ''}. A IA responde automaticamente.`;
    return STATUS_LABEL[state] || state;
  }

  get showAiCard(): boolean {
    return !this.ai.configured || this.recoveryPending > 0;
  }

  get aiStatusText(): string {
    if (!this.ai.configured) return 'Nenhuma chave de IA configurada. Abra Configurações → IA e salve a chave da Groq ou do Gemini.';
    return `${this.recoveryPending ? `${this.recoveryPending} mensagem(ns) na fila de recuperação. ` : ''}Provedores: ${(this.ai.providers || []).join(', ') || 'nenhum'}.`;
  }

  fmtDate(iso: string): string {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
  }

  bindSocket(): void {
    if (this.socketBound || !this.socket.instance) return;
    // If socket not yet created, wait a tick (AppComponent connects it)
    this.socketBound = true;
    const s = this.socket.instance;
    s.on('whatsapp:status', (status: any) => { this.wa = status || this.wa; });
    s.on('whatsapp:qr', ({ qr }: any) => { this.wa = { ...this.wa, status: 'qr', qr }; });
    s.on('conversations:changed', () => this.scheduleRefresh());
    s.on('conversations:stats', (stats: any) => { this.conversationsStats = stats; this.state.conversations = stats; });
    s.on('stats', (stats: any) => { this.stats = stats; this.state.stats = stats; });
    s.on('ai:notice', (notice: any) => { this.showToast(notice?.message || 'Aviso da IA.', notice?.type === 'ai_error' ? 'error' : 'ok'); this.refreshAi(); });
    s.on('disconnect', () => { this.wa = { ...this.wa, status: 'connecting', error: 'Reconectando ao servidor local…' }; });
  }

  async refreshAll(): Promise<void> {
    // ensure socket listeners bound after connect
    setTimeout(() => this.ensureSocketBound(), 0);
    await Promise.allSettled([this.refreshStats(), this.refreshAi(), this.loadConversations(), this.refreshWhatsApp()]);
  }

  ensureSocketBound(): void {
    if (!this.socketBound && this.socket.instance) {
      this.socketBound = true;
      const s = this.socket.instance;
      s.on('whatsapp:status', (status: any) => { this.wa = status || this.wa; });
      s.on('whatsapp:qr', ({ qr }: any) => { this.wa = { ...this.wa, status: 'qr', qr }; });
      s.on('conversations:changed', () => this.scheduleRefresh());
      s.on('conversations:stats', (stats: any) => { this.conversationsStats = stats; this.state.conversations = stats; });
      s.on('stats', (stats: any) => { this.stats = stats; this.state.stats = stats; });
      s.on('ai:notice', (notice: any) => { this.showToast(notice?.message || 'Aviso da IA.', notice?.type === 'ai_error' ? 'error' : 'ok'); this.refreshAi(); });
      s.on('disconnect', () => { this.wa = { ...this.wa, status: 'connecting', error: 'Reconectando ao servidor local…' }; });
    } else if (!this.socket.instance) {
      setTimeout(() => this.ensureSocketBound(), 300);
    }
  }

  scheduleRefresh(): void {
    clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => {
      this.loadConversations();
      if (this.selectedId) this.loadMessages(this.selectedId, true);
      this.refreshAi();
    }, 150);
  }

  async refreshStats(): Promise<void> {
    try {
      const data = await this.api.get<any>('/api/state');
      this.state.settings = data.settings;
      this.state.stats = data.stats;
      this.state.backups = data.backups || [];
      this.state.conversations = data.conversations || this.state.conversations;
      this.stats = data.stats || {};
      this.conversationsStats = data.conversations || this.conversationsStats;
    } catch { /* noop */ }
  }

  async refreshWhatsApp(): Promise<void> {
    try {
      const data = await this.api.get<any>('/api/whatsapp/status');
      this.wa = data.whatsapp || this.wa;
    } catch {
      this.wa = { status: 'disabled', error: 'Não foi possível consultar o WhatsApp.' };
    }
  }

  async refreshAi(): Promise<void> {
    try {
      const data = await this.api.get<any>('/api/attendance/status');
      this.ai = data.ai || this.ai;
      this.recoveryPending = Number(data.recovery || 0);
      if (data.whatsapp) this.wa = data.whatsapp;
    } catch { /* noop */ }
  }

  async loadConversations(): Promise<void> {
    try {
      const data = await this.api.get<any>(`/api/conversations?q=${encodeURIComponent(this.filter)}`);
      this.conversations = data.conversations || [];
      if (!this.selectedId && this.conversations.length) {
        this.openConversation(this.conversations[0].id);
      }
    } catch (error: any) {
      this.conversations = [];
    } finally {
      this.loadingConversations = false;
    }
  }

  onFilterChange(_value: string): void {
    clearTimeout(this.filterTimer);
    this.filterTimer = setTimeout(() => this.loadConversations(), 250);
  }

  async openConversation(id: string): Promise<void> {
    this.selectedId = id;
    await this.loadMessages(id);
  }

  async loadMessages(id: string, quiet = false): Promise<void> {
    if (!id || id !== this.selectedId) return;
    try {
      const data = await this.api.get<any>(`/api/conversations/${id}/messages`);
      this.selectedConversation = data.conversation || null;
      this.messages = data.messages || [];
      // refresh list item unread locally
      const item = this.conversations.find((c) => c.id === id);
      if (item) item.unread = 0;
      if (!quiet) setTimeout(() => this.scrollToBottom(), 0);
      else this.scrollToBottomIfNear();
    } catch (error: any) {
      if (!quiet) this.showToast(error.message, 'error');
    }
  }

  async connectWhatsApp(): Promise<void> {
    this.waConnecting = true;
    try {
      const data = await this.api.post<any>('/api/whatsapp/connect');
      this.wa = data.whatsapp || this.wa;
      this.showToast('Conexão iniciada. Leia o QR Code com o celular da clínica.');
    } catch (error: any) {
      this.showToast(error.message, 'error');
    } finally {
      this.waConnecting = false;
    }
  }

  async logoutWhatsApp(): Promise<void> {
    if (!window.confirm('Desconectar o número do WhatsApp? Será preciso ler o QR Code de novo.')) return;
    try {
      const data = await this.api.post<any>('/api/whatsapp/logout');
      this.wa = data.whatsapp || this.wa;
      this.showToast('WhatsApp desconectado.');
    } catch (error: any) {
      this.showToast(error.message, 'error');
    }
  }

  async retryRecovery(): Promise<void> {
    try {
      const result = await this.api.post<any>('/api/ai/recovery/process');
      this.showToast(`Fila reprocessada: ${result.processed || 0} resolvida(s), ${result.failed || 0} com falha.`);
      this.refreshAi();
      this.scheduleRefresh();
    } catch (error: any) {
      this.showToast(error.message, 'error');
    }
  }

  async sendMessage(): Promise<void> {
    const text = String(this.draft || '').trim();
    if (!text || !this.selectedId) return;
    this.sending = true;
    try {
      await this.api.post(`/api/conversations/${this.selectedId}/messages`, { text });
      this.draft = '';
      await this.loadMessages(this.selectedId, true);
      this.scheduleRefresh();
      setTimeout(() => this.scrollToBottom(), 0);
    } catch (error: any) {
      this.showToast(error.message, 'error');
    } finally {
      this.sending = false;
    }
  }

  async changePause(paused: boolean, reason = ''): Promise<void> {
    if (!this.selectedId) return;
    try {
      const route = paused ? 'pause' : 'resume';
      await this.api.post(`/api/conversations/${this.selectedId}/${route}`, paused ? { reason } : {});
      await this.loadMessages(this.selectedId, true);
      this.scheduleRefresh();
      this.showToast(paused ? 'IA pausada nesta conversa.' : 'Conversa devolvida para a IA.');
    } catch (error: any) {
      this.showToast(error.message, 'error');
    }
  }

  async transferConversation(reason: string): Promise<void> {
    if (!this.selectedId) return;
    try {
      await this.api.post(`/api/conversations/${this.selectedId}/transfer`, { reason });
      await this.loadMessages(this.selectedId, true);
      this.scheduleRefresh();
      this.showToast('Conversa transferida e equipe avisada.');
    } catch (error: any) {
      this.showToast(error.message, 'error');
    }
  }

  private scrollToBottom(): void {
    const box = document.querySelector('.chat-messages') as HTMLElement | null;
    if (box) box.scrollTop = box.scrollHeight;
  }

  private scrollToBottomIfNear(): void {
    const box = document.querySelector('.chat-messages') as HTMLElement | null;
    if (!box) return;
    const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
    if (atBottom) box.scrollTop = box.scrollHeight;
  }

  private showToast(message: string, type: 'ok' | 'error' = 'ok'): void {
    const el = document.querySelector('.toast') as HTMLElement | null;
    if (!el) return;
    el.textContent = message;
    el.classList.toggle('error', type === 'error');
    el.hidden = false;
    setTimeout(() => { el.hidden = true; }, 4000);
  }
}

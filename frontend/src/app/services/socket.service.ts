import { Injectable } from '@angular/core';

declare const io: any;

@Injectable({ providedIn: 'root' })
export class SocketService {
  private socket: any = null;

  connect(handlers: Record<string, (...args: any[]) => void>): void {
    if (this.socket || typeof io !== 'function') return;
    this.socket = io({ withCredentials: true });
    for (const [event, handler] of Object.entries(handlers)) {
      this.socket.on(event, handler);
    }
  }

  disconnect(): void {
    if (this.socket) {
      this.socket.disconnect();
      this.socket = null;
    }
  }

  get instance(): any {
    return this.socket;
  }
}

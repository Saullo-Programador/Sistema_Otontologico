import { Injectable } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';

@Injectable({ providedIn: 'root' })
export class ApiService {
  onUnauthorized: (() => void) | null = null;

  constructor(private http: HttpClient) {}

  async get<T = any>(path: string): Promise<T> {
    return this.request<T>('GET', path);
  }

  async post<T = any>(path: string, body?: unknown): Promise<T> {
    return this.request<T>('POST', path, body ?? {});
  }

  async put<T = any>(path: string, body?: unknown): Promise<T> {
    return this.request<T>('PUT', path, body ?? {});
  }

  async delete<T = any>(path: string): Promise<T> {
    return this.request<T>('DELETE', path);
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    try {
      const obs =
        method === 'GET'
          ? this.http.get<T>(path, { withCredentials: true })
          : method === 'POST'
            ? this.http.post<T>(path, body, { withCredentials: true })
            : method === 'PUT'
              ? this.http.put<T>(path, body, { withCredentials: true })
              : this.http.delete<T>(path, { withCredentials: true });
      return await firstValueFrom(obs);
    } catch (err) {
      if (err instanceof HttpErrorResponse) {
        if (err.status === 401 && path.startsWith('/api/')) {
          this.onUnauthorized?.();
        }
        const message = err.error?.error || 'Nao foi possivel concluir a acao.';
        const error = new Error(message) as Error & { status?: number };
        error.status = err.status;
        throw error;
      }
      throw err;
    }
  }
}

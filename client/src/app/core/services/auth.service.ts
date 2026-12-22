import { HttpClient } from '@angular/common/http';
import { DestroyRef, inject, Injectable } from '@angular/core';
import { Router } from '@angular/router';
import { tap, timeout } from 'rxjs';

export interface AuthStatus {
  configured: boolean;
  expiresAt: number | null;
  hint: string;
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private expiryTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly channel = typeof window.BroadcastChannel === 'function'
    ? new window.BroadcastChannel('lens-auth')
    : null;

  constructor() {
    if (this.channel) this.channel.onmessage = (event) => {
      if (event.data === 'signed-out') this.lock();
    };
    inject(DestroyRef).onDestroy(() => {
      this.channel?.close();
      clearTimeout(this.expiryTimer);
    });
  }

  status() {
    return this.http.get<AuthStatus>('/api/auth/session').pipe(
      timeout(10_000), tap(({ expiresAt }) => this.watchExpiry(expiresAt)),
    );
  }

  signIn(password: string) {
    return this.http.post<AuthStatus>('/api/auth/login', { password }).pipe(
      timeout(10_000), tap(({ expiresAt }) => this.watchExpiry(expiresAt)),
    );
  }

  signOut() {
    return this.http.post<void>('/api/auth/logout', {}).pipe(
      timeout(10_000),
      tap(() => {
        this.channel?.postMessage('signed-out');
        this.lock();
      }),
    );
  }

  lock(): void {
    clearTimeout(this.expiryTimer);
    const current = this.router.url;
    if (!/^\/login(?:[?#]|$)/.test(current)) {
      void this.router.navigate(['/login'], { queryParams: { returnTo: current }, replaceUrl: true });
    }
  }

  private watchExpiry(expiresAt: number | null): void {
    clearTimeout(this.expiryTimer);
    if (expiresAt !== null) {
      this.expiryTimer = setTimeout(() => this.lock(), Math.max(0, expiresAt - Date.now()));
    }
  }
}

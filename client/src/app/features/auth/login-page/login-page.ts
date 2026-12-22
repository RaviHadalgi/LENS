import { Component, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { finalize } from 'rxjs';
import { AuthService, type AuthStatus } from '../../../core/services/auth.service';
import { LensButton } from '../../../shared/components/lens-button/lens-button';

@Component({
  selector: 'app-login-page',
  imports: [FormsModule, LensButton],
  templateUrl: './login-page.html',
  styleUrl: './login-page.css',
})
export class LoginPage implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly destroy = inject(DestroyRef);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  protected readonly status = signal<AuthStatus | null>(null);
  protected readonly loading = signal(true);
  protected readonly signingIn = signal(false);
  protected readonly hintVisible = signal(false);
  protected readonly error = signal('');
  protected password = '';

  ngOnInit(): void {
    this.load();
  }

  protected load(): void {
    this.loading.set(true);
    this.error.set('');
    this.auth.status().pipe(
      takeUntilDestroyed(this.destroy), finalize(() => this.loading.set(false)),
    ).subscribe({
      next: (status) => {
        this.status.set(status);
        if (status.expiresAt !== null) this.openWorkspace();
      },
      error: () => this.error.set('Could not reach the LENS server. Try again.'),
    });
  }

  protected signIn(): void {
    if (!this.password || this.signingIn()) return;
    this.signingIn.set(true);
    this.error.set('');
    this.auth.signIn(this.password).pipe(
      takeUntilDestroyed(this.destroy),
      finalize(() => { this.password = ''; this.signingIn.set(false); }),
    ).subscribe({
      next: () => this.openWorkspace(),
      error: (error) => this.error.set(error.error?.message ?? 'Could not sign in. Try again.'),
    });
  }

  private openWorkspace(): void {
    const path = this.route.snapshot.queryParamMap.get('returnTo') ?? '';
    const local = path.startsWith('/') && !path.startsWith('//') && !path.includes('\\')
      && !/^\/login(?:[/?#]|$)/.test(path);
    void this.router.navigateByUrl(local ? path : '/ask', { replaceUrl: true });
  }
}

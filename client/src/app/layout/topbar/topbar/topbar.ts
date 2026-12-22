import { Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { finalize } from 'rxjs';
import { AuthService } from '../../../core/services/auth.service';
import { LensButton } from '../../../shared/components/lens-button/lens-button';

@Component({
  selector: 'app-topbar',
  imports: [LensButton],
  templateUrl: './topbar.html',
  styleUrl: './topbar.css',
})
export class Topbar {
  private readonly auth = inject(AuthService);
  private readonly destroy = inject(DestroyRef);
  protected readonly signingOut = signal(false);
  protected readonly signOutError = signal('');

  protected signOut(): void {
    this.signingOut.set(true);
    this.signOutError.set('');
    this.auth.signOut().pipe(
      takeUntilDestroyed(this.destroy), finalize(() => this.signingOut.set(false)),
    ).subscribe({ error: () => this.signOutError.set('Could not sign out. Try again.') });
  }
}

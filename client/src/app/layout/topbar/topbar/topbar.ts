import { Component, DestroyRef, ElementRef, inject, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { finalize } from 'rxjs';
import { AuthService } from '../../../core/services/auth.service';

@Component({
  selector: 'app-topbar',
  imports: [RouterLink],
  host: { '(document:click)': 'closeOnOutsideClick($event)' },
  templateUrl: './topbar.html',
  styleUrl: './topbar.css',
})
export class Topbar {
  private readonly auth = inject(AuthService);
  private readonly destroy = inject(DestroyRef);
  private readonly account = viewChild<ElementRef<HTMLDetailsElement>>('account');
  protected readonly router = inject(Router);
  protected readonly signingOut = signal(false);
  protected readonly signOutError = signal('');

  protected closeOnOutsideClick(event: Event): void {
    const menu = this.account()?.nativeElement;
    if (menu?.open && event.target instanceof Node && !menu.contains(event.target)) menu.open = false;
  }

  protected closeOnEscape(event: Event, avatar: HTMLElement): void {
    const menu = this.account()?.nativeElement;
    if (!menu?.open) return;
    event.preventDefault();
    event.stopPropagation();
    menu.open = false;
    avatar.focus();
  }

  protected signOut(): void {
    if (this.signingOut()) return;
    this.signingOut.set(true);
    this.signOutError.set('');
    this.auth.signOut().pipe(
      takeUntilDestroyed(this.destroy), finalize(() => this.signingOut.set(false)),
    ).subscribe({ error: () => this.signOutError.set('Could not sign out. Try again.') });
  }
}

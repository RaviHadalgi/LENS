import { Component, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { finalize } from 'rxjs';
import { workspacePath } from '../../../core/auth/auth-access';
import { AuthService, type PasswordChange } from '../../../core/services/auth.service';
import { LensButton } from '../../../shared/components/lens-button/lens-button';

@Component({
  selector: 'app-change-password-page',
  imports: [FormsModule, RouterLink, LensButton],
  templateUrl: './change-password-page.html',
  styleUrl: '../auth-page.css',
})
export class ChangePasswordPage implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly destroy = inject(DestroyRef);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  protected readonly destination = workspacePath(this.route.snapshot.queryParamMap.get('returnTo'));
  protected readonly firstSignIn = signal(false);
  protected readonly loading = signal(true);
  protected readonly ready = signal(false);
  protected readonly saving = signal(false);
  protected readonly error = signal('');
  protected readonly fields: PasswordChange = {
    currentPassword: '', newPassword: '', confirmPassword: '', hintQuestion: '', hint: '',
  };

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
        if (status.expiresAt === null) {
          void this.router.navigate(['/login'], { queryParams: { returnTo: this.destination }, replaceUrl: true });
          return;
        }
        this.firstSignIn.set(status.mustChangePassword);
        this.fields.hintQuestion = status.hintQuestion;
        this.fields.hint = status.hint;
        this.ready.set(true);
      },
      error: () => this.error.set('Could not reach the LENS server. Try again.'),
    });
  }

  protected save(): void {
    if (this.saving()) return;
    if (this.fields.newPassword !== this.fields.confirmPassword) {
      this.error.set('The new passwords don’t match.');
      return;
    }
    this.saving.set(true);
    this.error.set('');
    this.auth.changePassword(this.fields).pipe(
      takeUntilDestroyed(this.destroy), finalize(() => this.saving.set(false)),
    ).subscribe({
      next: () => void this.router.navigateByUrl(this.destination, { replaceUrl: true }),
      error: (error) => this.error.set(error.error?.message ?? 'Could not change your password. Try again.'),
    });
  }

  protected signOut(): void {
    this.auth.signOut().pipe(takeUntilDestroyed(this.destroy)).subscribe({
      error: () => this.error.set('Could not sign out. Try again.'),
    });
  }
}

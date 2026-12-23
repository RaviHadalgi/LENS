import { Component, computed, DestroyRef, DOCUMENT, inject, input, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { finalize, fromEvent, merge, timeout, TimeoutError, timer } from 'rxjs';
import { LensApiService, type AskModelStatus } from '../../../../core/services/lens-api.service';
import { LensBadge, type LensBadgeTone } from '../../../../shared/components/lens-badge/lens-badge';
import { LensButton } from '../../../../shared/components/lens-button/lens-button';
import { LensFormField } from '../../../../shared/components/lens-form-field/lens-form-field';
import { LensModal } from '../../../../shared/components/lens-modal/lens-modal';

const refreshIntervalMs = 30_000;

@Component({
  selector: 'app-ask-model-picker',
  imports: [FormsModule, LensBadge, LensButton, LensFormField, LensModal],
  templateUrl: './ask-model-picker.html',
  styles: `
    .model-trigger {
      min-height: 32px;
      padding: 0;
      border: 0;
      border-radius: 8px;
      background: transparent;
      cursor: pointer;
    }
    .model-trigger:disabled { cursor: default; }
    .model-status { margin: 0 0 14px; color: #626d7c; font-size: 13px; overflow-wrap: anywhere; }
    .model-error { margin: 10px 0 0; color: #963c3c; font-size: 13px; }
  `,
})
export class AskModelPicker implements OnInit {
  private readonly api = inject(LensApiService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly document = inject(DOCUMENT);
  private readonly checked = signal(false);

  readonly disabled = input(false);
  protected readonly opened = signal(false);
  protected readonly checking = signal(false);
  protected readonly saving = signal(false);
  protected readonly state = signal<AskModelStatus | null>(null);
  protected readonly checkTimedOut = signal(false);
  protected readonly selection = signal<string | null>(null);
  protected readonly error = signal('');
  protected readonly busy = computed(() => this.checking() || this.saving());

  protected readonly indicator = computed<{ label: string; tone: LensBadgeTone }>(() => {
    const status = this.state();
    if (this.checking() && (!this.checked() || this.opened())) return { label: 'Checking', tone: 'neutral' };
    if (this.checkTimedOut() || status?.connection === 'not-responding') {
      return { label: 'Not responding', tone: 'warning' };
    }
    if (!status) return { label: 'Status unknown', tone: 'warning' };
    if (status.connection === 'offline') return { label: 'Offline', tone: 'danger' };
    if (status.connection !== 'connected') return { label: 'Unavailable', tone: 'warning' };
    if (status.modelStatus === 'ready') return { label: 'Ready', tone: 'success' };
    return status.modelStatus === 'off'
      ? { label: 'Connected', tone: 'success' }
      : { label: 'Model unavailable', tone: 'warning' };
  });

  protected readonly message = computed(() => {
    const status = this.state();
    if (this.checking()) return 'Checking the Ollama connection…';
    if (this.checkTimedOut()) return 'LENS took too long to check the connection. Try again.';
    if (!status) return 'LENS could not check the model connection.';
    switch (status.connection) {
      case 'offline': return 'Ollama is offline. Start it on the computer running LENS and check again.';
      case 'not-responding': return 'Ollama took too long to respond. Check the connection again.';
      case 'cloud-enabled': return 'Turn off Ollama cloud features to use local models in LENS.';
      case 'unverified': return 'LENS could not confirm local-only mode or load the installed models.';
    }
    switch (status.modelStatus) {
      case 'ready': return `${status.selectedModel} is available for Ask.`;
      case 'missing': return `${status.selectedModel} is no longer installed in Ollama.`;
      case 'incompatible': return `${status.selectedModel} does not support local text answers.`;
      case 'unchecked': return 'Ollama is connected. The selected model could not be verified.';
      case 'off': return status.models.length
        ? 'Ollama is connected. Ask is using source excerpts only.'
        : 'Ollama is connected. Install a local chat model to enable synthesis.';
    }
  });

  ngOnInit(): void {
    this.check();
    merge(timer(refreshIntervalMs, refreshIntervalMs), fromEvent(this.document, 'visibilitychange')).pipe(
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(() => {
      if (this.document.visibilityState === 'visible' && !this.opened() && !this.disabled()) this.check();
    });
  }

  protected open(): void {
    this.opened.set(true);
    this.check();
  }

  protected close(): void {
    if (!this.saving()) this.opened.set(false);
  }

  protected check(): void {
    if (this.busy()) return;
    this.checking.set(true);
    this.error.set('');
    this.api.getAskModel().pipe(
      timeout(7_000), takeUntilDestroyed(this.destroyRef), finalize(() => {
        this.checked.set(true);
        this.checking.set(false);
      }),
    ).subscribe({
      next: (status) => {
        this.checkTimedOut.set(false);
        this.update(status);
      },
      error: (error: unknown) => {
        this.state.set(null);
        this.checkTimedOut.set(error instanceof TimeoutError);
      },
    });
  }

  protected save(): void {
    const state = this.state();
    const model = this.selection();
    if (!state || this.busy() || this.disabled() || model === state.selectedModel) return;

    this.saving.set(true);
    this.error.set('');
    this.api.setAskModel(model).pipe(
      timeout(7_000), takeUntilDestroyed(this.destroyRef), finalize(() => this.saving.set(false)),
    ).subscribe({
      next: (status) => this.update(status),
      error: (error) => this.error.set(error?.error?.message ?? 'Could not save the model. Try again.'),
    });
  }

  private update(status: AskModelStatus): void {
    this.state.set(status);
    this.selection.set(status.selectedModel);
  }
}

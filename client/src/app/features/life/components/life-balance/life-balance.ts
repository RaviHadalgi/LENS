import {
  afterNextRender, Component, computed, DestroyRef, ElementRef, inject, Injector, OnInit, signal, viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { finalize, timeout } from 'rxjs';

import { LensApiService, type LifeDimension } from '../../../../core/services/lens-api.service';
import { LensButton } from '../../../../shared/components/lens-button/lens-button';
import { LensFormField } from '../../../../shared/components/lens-form-field/lens-form-field';

function labelColor(hex: string): '#000' | '#fff' {
  const red = linearChannel(Number.parseInt(hex.slice(1, 3), 16) / 255);
  const green = linearChannel(Number.parseInt(hex.slice(3, 5), 16) / 255);
  const blue = linearChannel(Number.parseInt(hex.slice(5, 7), 16) / 255);
  const luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  return luminance > 0.179 ? '#000' : '#fff';
}

function linearChannel(value: number): number {
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

@Component({
  selector: 'app-life-balance',
  imports: [FormsModule, LensButton, LensFormField],
  templateUrl: './life-balance.html',
  styleUrl: './life-balance.css',
})
export class LifeBalance implements OnInit {
  private readonly api = inject(LensApiService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly nameField = viewChild<ElementRef<HTMLInputElement>>('nameField');
  private readonly cancelDeleteButton = viewChild<ElementRef<HTMLButtonElement>>('cancelDeleteButton');
  private readonly addButton = viewChild.required<LensButton, ElementRef<HTMLElement>>('addButton', { read: ElementRef });
  private requestId = '';

  readonly dimensions = signal<LifeDimension[]>([]);
  readonly loadState = signal<'loading' | 'ready' | 'error'>('loading');
  readonly editing = signal<LifeDimension | null>(null);
  readonly confirmingDelete = signal(false);
  readonly name = signal('');
  readonly color = signal('#5483bf');
  readonly busy = signal(false);
  readonly error = signal('');
  readonly notice = signal('');

  readonly wheel = computed(() => {
    const dimensions = this.dimensions();
    const step = 360 / Math.max(dimensions.length, 1);
    const entries = dimensions.map((dimension, index) => {
      const angle = (index + 0.5) * step * Math.PI / 180;
      return {
        ...dimension, number: index + 1, ink: labelColor(dimension.color),
        left: 50 + 36 * Math.sin(angle),
        top: 50 - 36 * Math.cos(angle),
      };
    });
    const colors = dimensions.map(({ color }, index) => `${color} ${index * step}deg ${(index + 1) * step}deg`);
    return {
      entries,
      step: `${step}deg`,
      gradient: `conic-gradient(${colors.join(', ')})`,
    };
  });

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loadState.set('loading');
    this.api.listLifeDimensions().pipe(timeout(10_000), takeUntilDestroyed(this.destroyRef)).subscribe({
      next: ({ dimensions }) => {
        this.dimensions.set(dimensions);
        this.loadState.set('ready');
      },
      error: () => this.loadState.set('error'),
    });
  }

  openEditor(dimension: LifeDimension | null = null): void {
    this.editing.set(dimension);
    this.confirmingDelete.set(false);
    this.name.set(dimension?.name ?? '');
    this.color.set(dimension?.color.toLowerCase() ?? '#5483bf');
    this.requestId = dimension ? '' : crypto.randomUUID();
    this.error.set('');
    this.notice.set('');
    this.dialog().nativeElement.showModal();
    this.focusName();
  }

  save(): void {
    const name = this.name().trim();
    if (this.busy() || !name) return;
    const editing = this.editing();
    const input = { name, color: this.color() };
    const request = editing
      ? this.api.updateLifeDimension(editing.id, input)
      : this.api.createLifeDimension(input, this.requestId);

    this.busy.set(true);
    this.error.set('');
    request.pipe(timeout(10_000), takeUntilDestroyed(this.destroyRef), finalize(() => this.busy.set(false))).subscribe({
      next: ({ dimension }) => {
        this.dimensions.update((dimensions) =>
          dimensions.some((entry) => entry.id === dimension.id)
            ? dimensions.map((entry) => entry.id === dimension.id ? dimension : entry)
            : [...dimensions, dimension],
        );
        this.notice.set(editing ? 'Dimension updated.' : 'Dimension added.');
        this.dialog().nativeElement.close();
      },
      error: (error) => this.error.set(error?.error?.message ?? 'Could not save the dimension. Try again.'),
    });
  }

  askToDelete(): void {
    this.error.set('');
    this.confirmingDelete.set(true);
    afterNextRender(() => this.cancelDeleteButton()?.nativeElement.focus(), { injector: this.injector });
  }

  cancelDelete(): void {
    this.error.set('');
    this.confirmingDelete.set(false);
    this.focusName();
  }

  remove(): void {
    const dimension = this.editing();
    if (!dimension || this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    this.api.deleteLifeDimension(dimension.id).pipe(
      timeout(10_000), takeUntilDestroyed(this.destroyRef), finalize(() => this.busy.set(false)),
    ).subscribe({
      next: () => {
        this.dimensions.update((dimensions) => dimensions.filter(({ id }) => id !== dimension.id));
        this.notice.set('Dimension deleted.');
        this.dialog().nativeElement.close();
        afterNextRender(() => this.addButton().nativeElement.querySelector('button')?.focus(), {
          injector: this.injector,
        });
      },
      error: (error) => this.error.set(error?.error?.message ?? 'Could not delete the dimension. Try again.'),
    });
  }

  close(): void {
    if (!this.busy()) this.dialog().nativeElement.close();
  }

  cancelDialog(event: Event): void {
    if (this.busy()) event.preventDefault();
  }

  private focusName(): void {
    afterNextRender(() => this.nameField()?.nativeElement.focus(), { injector: this.injector });
  }
}

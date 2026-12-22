import {
  afterNextRender, Component, computed, DestroyRef, ElementRef, inject, Injector, input, signal, viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { finalize, timeout } from 'rxjs';

import { LensApiService, type LifeGoal, type LifeGoalInput } from '../../../../core/services/lens-api.service';
import { LensButton } from '../../../../shared/components/lens-button/lens-button';
import { LensFormField } from '../../../../shared/components/lens-form-field/lens-form-field';

const emptyGoal: LifeGoalInput = { title: '', type: '', frequency: '', description: '' };
const goalTemplates = [
  { type: 'Habit', frequency: 'Daily' },
  { type: 'Routine', frequency: 'Weekly' },
  { type: 'Recurring goal', frequency: 'Monthly' },
  { type: 'Periodic review', frequency: 'Quarterly' },
  { type: 'Annual goal', frequency: 'Yearly' },
  { type: 'Challenge', frequency: 'Fixed duration' },
  { type: 'Short-term goal', frequency: 'Weeks or months' },
  { type: 'Long-term goal', frequency: 'Multiple years' },
  { type: 'Lifetime experience', frequency: 'Once or occasionally' },
  { type: 'Milestone', frequency: 'Once per achievement' },
  { type: 'Maintenance', frequency: 'Continuous' },
  { type: 'Situational goal', frequency: 'When needed' },
] as const;

@Component({
  selector: 'app-life-dimension-goals',
  imports: [FormsModule, LensButton, LensFormField],
  templateUrl: './life-dimension-goals.html',
  styleUrl: './life-dimension-goals.css',
})
export class LifeDimensionGoals {
  private readonly api = inject(LensApiService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly titleField = viewChild<ElementRef<HTMLInputElement>>('titleField');
  private readonly cancelDeleteButton = viewChild<ElementRef<HTMLButtonElement>>('cancelDeleteButton');
  private readonly addButton = viewChild.required<LensButton, ElementRef<HTMLElement>>('addButton', { read: ElementRef });
  private readonly reorderButton = viewChild<LensButton, ElementRef<HTMLElement>>('reorderButton', { read: ElementRef });
  private readonly goalList = viewChild<ElementRef<HTMLElement>>('goalList');
  private requestId = '';

  readonly dimensionId = input.required<number>();
  readonly goals = signal<LifeGoal[]>([]);
  readonly state = signal<'idle' | 'loading' | 'ready' | 'error'>('idle');
  readonly loadError = signal('');
  readonly editing = signal<LifeGoal | null>(null);
  readonly form = signal<LifeGoalInput>(emptyGoal);
  readonly deleting = signal(false);
  readonly orderDraft = signal<LifeGoal[] | null>(null);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly notice = signal('');

  readonly types = goalTemplates.map(({ type }) => type);
  readonly frequencies = goalTemplates.map(({ frequency }) => frequency);
  readonly frequencyHint = computed(() => {
    const type = this.form().type.trim().toLowerCase();
    const template = goalTemplates.find((item) => item.type.toLowerCase() === type);
    return template ? `Suggested frequency for ${template.type}: ${template.frequency}.` : '';
  });
  readonly visibleGoals = computed(() => this.orderDraft() ?? this.goals());
  readonly hasOrderChanges = computed(() =>
    this.orderDraft()?.some(({ id }, index) => id !== this.goals()[index]?.id) ?? false,
  );
  readonly canSave = computed(() => {
    const { title, type, frequency } = this.form();
    return Boolean(title.trim() && type.trim() && frequency.trim());
  });

  loadIfNeeded(): void {
    if (this.state() === 'idle') this.load();
  }

  load(): void {
    this.state.set('loading');
    this.api.listLifeGoals(this.dimensionId()).pipe(timeout(10_000), takeUntilDestroyed(this.destroyRef)).subscribe({
      next: ({ goals }) => {
        this.goals.set(goals);
        this.state.set('ready');
      },
      error: (error) => {
        this.loadError.set(error?.error?.message ?? 'Could not load the goals. Try again.');
        this.state.set('error');
      },
    });
  }

  openEditor(goal: LifeGoal | null = null): void {
    this.editing.set(goal);
    this.form.set(goal
      ? { title: goal.title, type: goal.type, frequency: goal.frequency, description: goal.description }
      : emptyGoal);
    this.requestId = goal ? '' : crypto.randomUUID();
    this.deleting.set(false);
    this.error.set('');
    this.notice.set('');
    this.dialog().nativeElement.showModal();
    this.focusTitle();
  }

  setField(field: keyof LifeGoalInput, value: string): void {
    this.form.update((form) => ({ ...form, [field]: value }));
  }

  saveGoal(): void {
    if (this.busy() || !this.canSave()) return;
    const { title, type, frequency, description } = this.form();
    const input = { title: title.trim(), type: type.trim(), frequency: frequency.trim(), description: description.trim() };
    const editing = this.editing();
    const request = editing
      ? this.api.updateLifeGoal(this.dimensionId(), editing.id, input)
      : this.api.createLifeGoal(this.dimensionId(), input, this.requestId);

    this.busy.set(true);
    this.error.set('');
    request.pipe(timeout(10_000), takeUntilDestroyed(this.destroyRef), finalize(() => this.busy.set(false))).subscribe({
      next: ({ goal }) => {
        this.goals.update((goals) =>
          goals.some(({ id }) => id === goal.id) ? goals.map((item) => item.id === goal.id ? goal : item) : [...goals, goal],
        );
        this.notice.set(editing ? 'Goal updated.' : 'Goal added.');
        this.dialog().nativeElement.close();
      },
      error: (error) => this.error.set(error?.error?.message ?? 'Could not save the goal. Try again.'),
    });
  }

  askToDelete(): void {
    this.deleting.set(true);
    this.error.set('');
    afterNextRender(() => this.cancelDeleteButton()?.nativeElement.focus(), { injector: this.injector });
  }

  cancelDelete(): void {
    this.deleting.set(false);
    this.error.set('');
    this.focusTitle();
  }

  deleteGoal(): void {
    const goal = this.editing();
    if (!goal || this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    this.api.deleteLifeGoal(this.dimensionId(), goal.id).pipe(
      timeout(10_000), takeUntilDestroyed(this.destroyRef), finalize(() => this.busy.set(false)),
    ).subscribe({
      next: () => this.finishDeletion(goal.id),
      error: (error) => {
        if (error?.status === 404) {
          this.finishDeletion(goal.id);
        } else {
          this.error.set(error?.error?.message ?? 'Could not delete the goal. Try again.');
        }
      },
    });
  }

  closeEditor(): void {
    if (!this.busy()) this.dialog().nativeElement.close();
  }

  cancelDialog(event: Event): void {
    if (this.busy()) event.preventDefault();
  }

  startReorder(): void {
    this.orderDraft.set(this.goals());
    this.error.set('');
    this.notice.set('');
    afterNextRender(() => this.goalList()?.nativeElement.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus(), {
      injector: this.injector,
    });
  }

  cancelReorder(): void {
    this.orderDraft.set(null);
    this.error.set('');
    this.notice.set('');
    this.focusAfterReorder();
  }

  moveGoal(index: number, step: -1 | 1, event: Event): void {
    const draft = this.orderDraft();
    const destination = index + step;
    if (!draft || this.busy() || destination < 0 || destination >= draft.length) return;
    const next = [...draft];
    [next[index], next[destination]] = [next[destination], next[index]];
    this.orderDraft.set(next);
    this.notice.set(`${draft[index].title} moved to position ${destination + 1}.`);
    const button = event.currentTarget as HTMLButtonElement;
    afterNextRender(() => {
      const focus = button.disabled ? button.parentElement?.querySelector<HTMLButtonElement>('button:not(:disabled)') : button;
      focus?.focus();
    }, { injector: this.injector });
  }

  saveOrder(): void {
    const draft = this.orderDraft();
    if (!draft || this.busy() || !this.hasOrderChanges()) return;
    this.busy.set(true);
    this.error.set('');
    this.api.reorderLifeGoals(this.dimensionId(), draft.map(({ id }) => id)).pipe(
      timeout(10_000), takeUntilDestroyed(this.destroyRef), finalize(() => this.busy.set(false)),
    ).subscribe({
      next: ({ goals }) => {
        this.goals.set(goals);
        this.orderDraft.set(null);
        this.notice.set('Goal order saved.');
        this.focusAfterReorder();
      },
      error: (error) => {
        if (error?.status === 409 && Array.isArray(error.error?.goals)) {
          const goals: LifeGoal[] = error.error.goals;
          const positions = new Map(draft.map(({ id }, index) => [id, index]));
          const appendAt = positions.size;
          this.goals.set(goals);
          this.orderDraft.set([...goals].sort((a, b) =>
            (positions.get(a.id) ?? appendAt) - (positions.get(b.id) ?? appendAt),
          ));
        }
        this.error.set(error?.error?.message ?? 'Could not save the goal order. Try again.');
      },
    });
  }

  private finishDeletion(id: number): void {
    this.goals.update((goals) => goals.filter((item) => item.id !== id));
    this.notice.set('Goal deleted.');
    this.dialog().nativeElement.close();
    afterNextRender(() => this.addButton().nativeElement.querySelector('button')?.focus(), { injector: this.injector });
  }

  private focusTitle(): void {
    afterNextRender(() => this.titleField()?.nativeElement.focus(), { injector: this.injector });
  }

  private focusAfterReorder(): void {
    afterNextRender(() => {
      const action = this.reorderButton() ?? this.addButton();
      action.nativeElement.querySelector('button')?.focus();
    }, { injector: this.injector });
  }
}

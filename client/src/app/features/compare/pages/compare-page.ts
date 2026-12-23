import { Component, computed, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { finalize, timeout } from 'rxjs';
import { LensApiService, type CompareAnswer, type SourceAccount, type SourceCategory } from '../../../core/services/lens-api.service';
import { LensButton } from '../../../shared/components/lens-button/lens-button';
import { CompareResult } from '../components/compare-result/compare-result';

@Component({
  selector: 'app-compare-page',
  imports: [FormsModule, LensButton, CompareResult, RouterLink],
  templateUrl: './compare-page.html',
  styleUrl: './compare-page.css',
})
export class ComparePage implements OnInit {
  private readonly api = inject(LensApiService);
  private readonly destroy = inject(DestroyRef);
  private loadedSources = false;

  protected readonly sources = signal<SourceAccount[]>([]);
  protected readonly categories = signal<SourceCategory[]>([]);
  protected readonly selected = signal(new Set<string>());
  protected readonly filter = signal('');
  protected readonly question = signal('');
  protected readonly loading = signal(true);
  protected readonly sourceError = signal(false);
  protected readonly submitting = signal(false);
  protected readonly error = signal('');
  protected readonly answer = signal<CompareAnswer | null>(null);

  protected readonly filteredSources = computed(() => {
    const filter = this.filter().trim().toLowerCase();
    return this.sources().filter((source) => this.sourceName(source).toLowerCase().includes(filter));
  });
  ngOnInit(): void {
    this.loadSources();
  }

  protected loadSources(): void {
    this.loading.set(true);
    this.sourceError.set(false);
    this.api.listSourceCategories().pipe(timeout(10_000), takeUntilDestroyed(this.destroy)).subscribe({
      next: ({ categories }) => this.categories.set(categories),
      error: () => this.categories.set([]),
    });
    this.api.listSources().pipe(
      timeout(10_000), takeUntilDestroyed(this.destroy), finalize(() => this.loading.set(false)),
    ).subscribe({
      next: ({ sources }) => {
        const previous = this.selected();
        this.sources.set(sources);
        this.selected.set(new Set(sources.flatMap(({ sourceKey }) =>
          !this.loadedSources || previous.has(sourceKey) ? [sourceKey] : [],
        )));
        this.loadedSources = true;
      },
      error: () => this.sourceError.set(true),
    });
  }

  protected selectCategory(id: number): void {
    const category = this.categories().find((item) => item.id === id);
    if (category) this.selected.set(new Set(category.sourceKeys.filter((key) => this.sources().some((source) => source.sourceKey === key))));
  }

  protected sourceName(source: SourceAccount): string {
    return source.displayName || source.profile?.name || source.handle || source.externalId;
  }

  protected selectAll(): void {
    this.selected.set(new Set(this.sources().map(({ sourceKey }) => sourceKey)));
  }

  protected clearSelection(): void {
    this.selected.set(new Set());
  }

  protected toggleSource(sourceKey: string, checked: boolean): void {
    this.selected.update((previous) => {
      const next = new Set(previous);
      if (checked) next.add(sourceKey);
      else next.delete(sourceKey);
      return next;
    });
  }

  protected handleEnter(event: Event, picker: HTMLDetailsElement): void {
    const keyboardEvent = event as KeyboardEvent;
    if (keyboardEvent.shiftKey || keyboardEvent.isComposing) return;
    event.preventDefault();
    picker.open = false;
    this.submit();
  }

  protected submit(): void {
    const question = this.question().trim();
    const keys = this.sources().filter(({ sourceKey }) => this.selected().has(sourceKey)).map(({ sourceKey }) => sourceKey);
    if (!question || !keys.length || this.submitting() || this.loading() || this.sourceError()) return;
    this.answer.set(null);
    this.error.set('');
    this.submitting.set(true);
    this.api.compareSources(question, keys).pipe(
      timeout(30_000), takeUntilDestroyed(this.destroy), finalize(() => this.submitting.set(false)),
    ).subscribe({
      next: (answer) => this.answer.set(answer),
      error: (error) => {
        this.error.set(error.error?.message ?? 'Could not compare your sources. Try again.');
        if (error.status === 409) this.loadSources();
      },
    });
  }
}

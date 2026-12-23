import { Component, DestroyRef, inject, input, OnInit, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { finalize, type Observable } from 'rxjs';
import { LensApiService, type SourceCategory } from '../../../../core/services/lens-api.service';
import { LensButton } from '../../../../shared/components/lens-button/lens-button';
import { LensModal } from '../../../../shared/components/lens-modal/lens-modal';

@Component({
  selector: 'app-source-category-editor',
  imports: [FormsModule, LensButton, LensModal],
  templateUrl: './source-category-editor.html',
  styles: `
    .category-form, .category-row { display:flex; flex-wrap:wrap; gap:8px; align-items:center; }
    .category-form input, .category-row strong, .category-row input { flex:1 1 160px; }
    .category-list, .memberships { display:grid; gap:10px; margin-top:14px; }
    .category-row { padding-top:8px; border-top:1px solid #e5e7eb; }
    .category-row strong { overflow-wrap:anywhere; font-size:14px; }
    .delete-impact { flex-basis:100%; margin:0; }
    label { display:flex; gap:8px; align-items:center; }
    input[type=checkbox] { accent-color:#5149b8; }
    .error { margin-top:12px; color:#9d2620; }
  `,
})
export class SourceCategoryEditor implements OnInit {
  private readonly api = inject(LensApiService);
  private readonly destroy = inject(DestroyRef);
  readonly categories = input.required<SourceCategory[]>();
  readonly source = input<{ sourceKey: string; name: string } | null>(null);
  readonly updated = output<SourceCategory[]>();
  readonly closed = output<void>();
  protected readonly selected = signal(new Set<number>());
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected name = '';
  protected editingId: number | null = null;
  protected deletingId: number | null = null;
  protected editedName = '';

  ngOnInit(): void {
    const sourceKey = this.source()?.sourceKey;
    this.selected.set(new Set(this.categories().filter((category) =>
      sourceKey && category.sourceKeys.includes(sourceKey),
    ).map(({ id }) => id)));
  }

  protected close(): void {
    if (!this.busy()) this.closed.emit();
  }

  protected toggle(id: number, checked: boolean): void {
    const selection = new Set(this.selected());
    if (checked) selection.add(id);
    else selection.delete(id);
    this.selected.set(selection);
  }

  protected add(): void {
    const name = this.name.trim();
    if (!name || this.busy()) return;
    this.save(this.api.createSourceCategory(name), () => { this.name = ''; });
  }

  protected rename(): void {
    if (this.editingId === null || !this.editedName.trim() || this.busy()) return;
    this.save(this.api.renameSourceCategory(this.editingId, this.editedName.trim()), () => { this.editingId = null; });
  }

  protected remove(id: number): void {
    if (this.busy()) return;
    this.save(this.api.deleteSourceCategory(id), () => { this.deletingId = null; });
  }

  protected saveMembership(): void {
    const source = this.source();
    if (!source || this.busy()) return;
    this.save(this.api.setSourceCategories(source.sourceKey, [...this.selected()]), () => this.closed.emit());
  }

  private save(request: Observable<{ categories: SourceCategory[] }>, done: () => void): void {
    this.busy.set(true);
    this.error.set('');
    request.pipe(takeUntilDestroyed(this.destroy), finalize(() => this.busy.set(false))).subscribe({
      next: ({ categories }) => { this.updated.emit(categories); done(); },
      error: (error) => this.error.set(error.error?.message ?? 'Could not save category changes. Try again.'),
    });
  }
}

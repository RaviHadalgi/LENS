import { Component, computed, ElementRef, inject, input, signal, viewChild } from '@angular/core';
import type { SourceCategory } from '../../../../core/services/lens-api.service';
import { LensBadge } from '../../../../shared/components/lens-badge/lens-badge';

const maxPanelWidth = 224;
const viewportMargin = 8;

@Component({
  selector: 'app-source-category-overflow',
  imports: [LensBadge],
  host: {
    '[class.categories-open]': 'open()',
    '(pointerenter)': 'showOnHover($event)',
    '(pointerleave)': 'hovered.set(false)',
    '(click)': '$event.stopPropagation()',
    '(keydown.escape)': 'closeWithEscape($event)',
    '(focusout)': 'closeOnOutsideFocus($event)',
    '(document:pointerdown)': 'closeOnOutsidePress($event)',
    '(window:resize)': 'positionIfOpen()',
  },
  template: `
    <button #trigger type="button" [attr.aria-label]="categories().length + ' more categories'"
      [attr.aria-expanded]="open()" (click)="toggle()">
      <app-lens-badge tone="info">+{{ categories().length }}</app-lens-badge>
    </button>
    @if (open()) {
      <ul aria-label="More categories" tabindex="0" [class.align-right]="position().alignRight"
        [style.max-width.px]="position().maxWidth">
        @for (category of categories(); track category.id) {
          <li>{{ category.name }}</li>
        }
      </ul>
    }
  `,
  styles: `
    :host { display: inline-flex; position: relative; }
    button {
      display: inline-flex;
      padding: 0;
      border: 0;
      border-radius: 8px;
      background: transparent;
      cursor: pointer;
    }
    ul {
      position: absolute;
      inset-block-start: 100%;
      left: 0;
      z-index: 1;
      box-sizing: border-box;
      width: max-content;
      max-block-size: 12rem;
      margin: 0;
      padding: 6px 10px;
      overflow: auto;
      overflow-wrap: anywhere;
      list-style: none;
      border: 1px solid #d9dfe8;
      border-radius: 10px;
      background: #fff;
      box-shadow: 0 6px 18px rgb(17 24 39 / 12%);
      color: #303944;
      font-size: 12px;
      line-height: 1.4;
      cursor: default;
    }
    ul.align-right { left: auto; right: 0; }
    li { padding-block: 4px; }
  `,
})
export class SourceCategoryOverflow {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly trigger = viewChild.required<ElementRef<HTMLButtonElement>>('trigger');
  private readonly pinned = signal(false);
  protected readonly hovered = signal(false);
  protected readonly position = signal({ alignRight: false, maxWidth: maxPanelWidth });
  readonly categories = input.required<readonly Pick<SourceCategory, 'id' | 'name'>[]>();
  protected readonly open = computed(() => this.hovered() || this.pinned());

  protected showOnHover(event: PointerEvent): void {
    if (event.pointerType !== 'mouse') return;
    this.hovered.set(true);
    this.positionIfOpen();
  }

  protected toggle(): void {
    if (this.pinned()) {
      this.dismiss();
      return;
    }
    this.pinned.set(true);
    this.positionIfOpen();
  }

  protected positionIfOpen(): void {
    if (!this.open()) return;
    const trigger = this.trigger().nativeElement;
    const { left, right } = trigger.getBoundingClientRect();
    const width = trigger.ownerDocument.documentElement.clientWidth;
    const spaceFromLeft = width - left - viewportMargin;
    const spaceFromRight = right - viewportMargin;
    const alignRight = spaceFromLeft < maxPanelWidth && spaceFromRight > spaceFromLeft;
    this.position.set({
      alignRight,
      maxWidth: Math.min(maxPanelWidth, alignRight ? spaceFromRight : spaceFromLeft),
    });
  }

  protected dismiss(): void {
    this.pinned.set(false);
    this.hovered.set(false);
  }

  protected closeWithEscape(event: Event): void {
    if (!this.open()) return;
    event.stopPropagation();
    this.dismiss();
    this.trigger().nativeElement.focus();
  }

  protected closeOnOutsideFocus(event: FocusEvent): void {
    if (!this.host.nativeElement.contains(event.relatedTarget as Node | null)) this.dismiss();
  }

  protected closeOnOutsidePress(event: PointerEvent): void {
    if (this.open() && !this.host.nativeElement.contains(event.target as Node | null)) this.dismiss();
  }
}

import { afterNextRender, Component, ElementRef, viewChild } from '@angular/core';
import { LifeBalance } from '../../components/life-balance/life-balance';
import { LifeTabs } from '../../components/life-tabs/life-tabs';

@Component({
  selector: 'app-life-page',
  imports: [LifeBalance, LifeTabs],
  template: `
    <div class="life-page">
      <h1 #heading tabindex="-1">Life</h1>
      <app-life-tabs />
      <app-life-balance />
    </div>
  `,
  styles: `
    .life-page { width: min(1100px, calc(100% - 48px)); margin: 0 auto; padding: 36px 0 60px; color: #17202a; }
    h1 { width: fit-content; font-size: 30px; font-weight: 700; letter-spacing: -0.04em; }
    h1:focus { outline: none; }
    @media (max-width: 720px) { .life-page { width: calc(100% - 28px); padding-top: 22px; } }
  `,
})
export class LifePage {
  private readonly heading = viewChild.required<ElementRef<HTMLHeadingElement>>('heading');

  constructor() {
    afterNextRender(() => this.heading().nativeElement.focus());
  }
}

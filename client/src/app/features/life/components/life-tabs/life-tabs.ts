import { Component } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';

@Component({
  selector: 'app-life-tabs',
  imports: [RouterLink, RouterLinkActive],
  template: `
    <nav aria-label="Life views">
      <a routerLink="/life" routerLinkActive="active" [routerLinkActiveOptions]="{ exact: true }"
        ariaCurrentWhenActive="page">Wheel of dimensions</a>
      <a routerLink="/life/dashboard" routerLinkActive="active"
        ariaCurrentWhenActive="page">Life balance dashboard</a>
    </nav>
  `,
  styles: `
    nav { display:flex; flex-wrap:wrap; gap:4px 8px; margin:14px 0 20px; border-bottom:1px solid #e1e5ea; }
    a { padding:9px 12px; border-bottom:2px solid transparent; color:#596577; font-size:14px; font-weight:600; }
    a:hover { background:#f5f5fa; }
    a.active { border-color:#5149b8; color:#443aa2; }
    a:focus-visible { outline:2px solid #5149b8; outline-offset:2px; }
  `,
})
export class LifeTabs {}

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
  styleUrl: '../../../../shared/components/view-tabs.css',
})
export class LifeTabs {}

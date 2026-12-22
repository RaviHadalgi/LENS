import { Component } from '@angular/core';
import { RouterLink, RouterLinkActive, type IsActiveMatchOptions } from '@angular/router';

@Component({
  selector: 'app-quiz-tabs',
  imports: [RouterLink, RouterLinkActive],
  template: `
    <nav aria-label="Quiz views">
      <a routerLink="/quiz" routerLinkActive="active" [routerLinkActiveOptions]="quizMatch"
        ariaCurrentWhenActive="page">Take a quiz</a>
      <a routerLink="/quiz/analysis" routerLinkActive="active" ariaCurrentWhenActive="page">Quiz analyses</a>
    </nav>
  `,
  styleUrl: '../../../../shared/components/view-tabs.css',
})
export class QuizTabs {
  protected readonly quizMatch: IsActiveMatchOptions = {
    paths: 'exact', queryParams: 'ignored', fragment: 'ignored', matrixParams: 'ignored',
  };
}

import { Routes } from '@angular/router';
import { AppShell } from './layout/app-shell/app-shell/app-shell';
import { AskPage } from './features/ask/pages/ask-page/ask-page';
import { SourcesPage } from './features/sources/pages/sources-page/sources-page';

const loadLifePage = () =>
  import('./features/life/pages/life-page/life-page').then((module) => module.LifePage);

export const routes: Routes = [
  {
    path: '',
    component: AppShell,
    children: [
      {
        path: '',
        pathMatch: 'full',
        redirectTo: 'ask',
      },
      {
        path: 'ask',
        component: AskPage,
      },
      {
        path: 'sources',
        component: SourcesPage,
      },
      {
        path: 'review',
        loadComponent: () =>
          import('./features/review/pages/review-page/review-page').then((module) => module.ReviewPage),
      },
      {
        path: 'quiz',
        loadComponent: () =>
          import('./features/quiz/pages/quiz-page/quiz-page').then((module) => module.QuizPage),
      },
      {
        path: 'life',
        children: [
          { path: '', pathMatch: 'full', loadComponent: loadLifePage },
          { path: 'dashboard', loadComponent: () => import('./features/life/pages/life-dashboard/life-dashboard').then((module) => module.LifeDashboard) },
          { path: 'topic/:sourceKey/:videoId', loadComponent: loadLifePage },
        ],
      },
      {
        path: 'tracker',
        loadComponent: () =>
          import('./features/tracker/pages/tracker-page/tracker-page').then((module) => module.TrackerPage),
      },
    ],
  },
  {
    path: '**',
    redirectTo: 'ask',
  },
];

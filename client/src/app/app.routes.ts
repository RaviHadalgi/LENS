import { Routes } from '@angular/router';
import { AppShell } from './layout/app-shell/app-shell/app-shell';
import { AskPage } from './features/ask/pages/ask-page/ask-page';
import { requireSignIn } from './core/auth/auth-access';

const loadQuizAnalysisPage = () =>
  import('./features/quiz/pages/quiz-analysis-page/quiz-analysis-page').then((module) => module.QuizAnalysisPage);

export const routes: Routes = [
  {
    path: '',
    component: AppShell,
    canActivateChild: [requireSignIn],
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
        loadComponent: () =>
          import('./features/sources/pages/sources-page/sources-page').then((module) => module.SourcesPage),
      },
      {
        path: 'review',
        loadComponent: () =>
          import('./features/review/pages/review-page/review-page').then((module) => module.ReviewPage),
      },
      {
        path: 'compare',
        loadComponent: () =>
          import('./features/compare/pages/compare-page').then((module) => module.ComparePage),
      },
      {
        path: 'quiz',
        children: [
          { path: '', pathMatch: 'full', loadComponent: () =>
            import('./features/quiz/pages/quiz-page/quiz-page').then((module) => module.QuizPage) },
          { path: 'analysis', pathMatch: 'full', loadComponent: loadQuizAnalysisPage },
          { path: 'analysis/:sourceKey/:videoId', loadComponent: loadQuizAnalysisPage },
        ],
      },
      {
        path: 'life',
        children: [
          { path: '', pathMatch: 'full', loadComponent: () =>
            import('./features/life/pages/life-page/life-page').then((module) => module.LifePage) },
          { path: 'dashboard', loadComponent: () => import('./features/life/pages/life-dashboard/life-dashboard').then((module) => module.LifeDashboard) },
          { path: 'topic/:sourceKey/:videoId', redirectTo: '/quiz/analysis/:sourceKey/:videoId' },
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
    path: 'login',
    loadComponent: () =>
      import('./features/auth/login-page/login-page').then((module) => module.LoginPage),
  },
  {
    path: 'change-password',
    loadComponent: () =>
      import('./features/auth/change-password-page/change-password-page').then((module) => module.ChangePasswordPage),
  },
  {
    path: '**',
    redirectTo: 'ask',
  },
];

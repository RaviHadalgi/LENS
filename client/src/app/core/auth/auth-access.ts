import { type HttpInterceptorFn } from '@angular/common/http';
import { inject, Injector } from '@angular/core';
import { type CanActivateChildFn, Router } from '@angular/router';
import { catchError, map, of, throwError } from 'rxjs';
import { AuthService } from '../services/auth.service';

export function workspacePath(requested: string | null): string {
  return requested?.startsWith('/') && !requested.startsWith('//') && !requested.includes('\\')
    && !/^\/(?:login|change-password)(?:[/?#]|$)/.test(requested) ? requested : '/ask';
}

export const requireSignIn: CanActivateChildFn = (_route, state) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const login = router.createUrlTree(['/login'], {
    queryParams: state.url === '/ask' ? {} : { returnTo: state.url },
  });
  return auth.status().pipe(
    map(({ expiresAt, mustChangePassword }) => {
      if (expiresAt === null) return login;
      return mustChangePassword
        ? router.createUrlTree(['/change-password'], { queryParams: { returnTo: state.url } })
        : true;
    }),
    catchError(() => of(login)),
  );
};

export const handleExpiredSession: HttpInterceptorFn = (request, next) => {
  if (!request.url.startsWith('/api/') || request.url.startsWith('/api/auth/')) return next(request);
  const injector = inject(Injector);
  return next(request).pipe(catchError((error) => {
    if (error.status === 401) injector.get(AuthService).lock();
    return throwError(() => error);
  }));
};

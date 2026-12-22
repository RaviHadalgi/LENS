import { Injectable, inject } from '@angular/core';
import { catchError, defer, Observable, of, shareReplay, timeout } from 'rxjs';

import { LensApiService } from './lens-api.service';

const sessionStorageKey = 'lens.tracker.sessionId';

@Injectable({ providedIn: 'root' })
export class TrackerSessionService {
  private readonly api = inject(LensApiService);
  private sessionId?: string;
  private readonly registration = defer(() => this.api.recordTrackerSession(this.getSessionId())).pipe(
    timeout(3_000),
    shareReplay(1),
  );

  record(): Observable<void> {
    return this.registration.pipe(catchError(() => of(undefined)));
  }

  private getSessionId(): string {
    if (this.sessionId) return this.sessionId;

    try {
      const previous = sessionStorage.getItem(sessionStorageKey);
      if (previous) {
        this.sessionId = previous;
        return previous;
      }
    } catch {
      // A browser that blocks storage can still record the current app load.
    }

    this.sessionId = crypto.randomUUID();
    try {
      sessionStorage.setItem(sessionStorageKey, this.sessionId);
    } catch {
      // Keep the ID in memory until the page closes.
    }
    return this.sessionId;
  }
}

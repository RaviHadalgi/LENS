import { TestBed } from '@angular/core/testing';
import { of, Subject, throwError } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { LensApiService } from './lens-api.service';
import { TrackerSessionService } from './tracker-session.service';

describe('TrackerSessionService', () => {
  afterEach(() => sessionStorage.removeItem('lens.tracker.sessionId'));

  function configure(recordTrackerSession: (id: string) => unknown): TrackerSessionService {
    TestBed.configureTestingModule({
      providers: [{ provide: LensApiService, useValue: { recordTrackerSession } }],
    });
    return TestBed.inject(TrackerSessionService);
  }

  it('shares registration between app startup and the dashboard using the existing tab ID', () => {
    const id = '79c06623-30af-4b0d-b9b3-5b08dbb5fe9d';
    sessionStorage.setItem('lens.tracker.sessionId', id);
    const response = new Subject<void>();
    const register = vi.fn(() => response);
    const service = configure(register);

    service.record().subscribe();
    service.record().subscribe();
    response.next(undefined);
    response.complete();
    service.record().subscribe();

    expect(register).toHaveBeenCalledExactlyOnceWith(id);
  });

  it('reuses the same ID when registration failed and is retried', () => {
    const register = vi.fn()
      .mockReturnValueOnce(throwError(() => new Error('Offline')))
      .mockReturnValue(of(undefined));
    const service = configure(register);

    service.record().subscribe();
    service.record().subscribe();

    const id = sessionStorage.getItem('lens.tracker.sessionId');
    expect(id).toBeTruthy();
    expect(register.mock.calls).toEqual([[id], [id]]);
  });
});

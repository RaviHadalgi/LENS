import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { catchError, map, of, startWith, Subject, switchMap, timeout } from 'rxjs';

import {
  LensApiService,
  type TrackerCounts,
  type TrackerOverview,
} from '../../../../core/services/lens-api.service';
import { TrackerSessionService } from '../../../../core/services/tracker-session.service';
import { LensButton } from '../../../../shared/components/lens-button/lens-button';

type Metric = keyof TrackerCounts;
type TrackerView =
  | { kind: 'loading' }
  | { kind: 'error' }
  | { kind: 'ready'; overview: TrackerOverview };

@Component({
  selector: 'app-tracker-page',
  imports: [DatePipe, DecimalPipe, RouterLink, LensButton],
  templateUrl: './tracker-page.html',
  styleUrl: './tracker-page.css',
})
export class TrackerPage {
  private readonly api = inject(LensApiService);
  private readonly session = inject(TrackerSessionService);
  readonly refresh = new Subject<void>();
  readonly metric = signal<Metric>('discovered');
  readonly period = signal<7 | 30>(7);

  readonly metrics: Array<{ key: Metric; label: string; description: string }> = [
    { key: 'sessions', label: 'App sessions', description: 'Recorded browser visits' },
    { key: 'discovered', label: 'Items discovered', description: 'Unique videos in your library' },
    { key: 'reviewed', label: 'Items reviewed', description: 'Videos with an approved transcript' },
    { key: 'quizzes', label: 'Quizzes completed', description: 'Saved attempts, including retakes' },
  ];
  readonly statuses = [
    { key: 'needsReview', label: 'Needs review' },
    { key: 'processed', label: 'Processed' },
    { key: 'discovered', label: 'Discovered' },
    { key: 'skipped', label: 'Skipped' },
    { key: 'processing', label: 'Processing' },
    { key: 'failed', label: 'Failed' },
  ] as const;

  readonly view = toSignal(
    this.refresh.pipe(
      startWith(undefined),
      switchMap(() =>
        this.session.record().pipe(
          switchMap(() => this.api.getTrackerOverview().pipe(timeout(10_000))),
          map((overview): TrackerView => ({ kind: 'ready', overview })),
          startWith({ kind: 'loading' } as const),
          catchError(() => of<TrackerView>({ kind: 'error' })),
        ),
      ),
    ),
    { initialValue: { kind: 'loading' } as const },
  );

  readonly chart = computed(() => {
    const view = this.view();
    if (view.kind !== 'ready') return null;

    const metric = this.metric();
    const days = view.overview.days.slice(-this.period());
    const counts = days.map((day) => day[metric]);
    const max = Math.max(1, ...counts);
    return {
      label: this.metrics.find((item) => item.key === metric)?.label,
      max,
      total: counts.reduce((sum, count) => sum + count, 0),
      days: days.map(({ date }, index) => ({
        date: `${date}T00:00:00Z`,
        count: counts[index],
        height: (counts[index] / max) * 100,
      })),
    };
  });
}

import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { LensApiService, type TrackerOverview } from '../../../../core/services/lens-api.service';
import { TrackerPage } from './tracker-page';

const overview: TrackerOverview = {
  totals: { sessions: 34, discovered: 20, reviewed: 7, quizzes: 3 },
  priorBrowserVisits: 12,
  library: { sources: 2, discovered: 10, needsReview: 3, processed: 5, skipped: 2, processing: 0, failed: 0 },
  days: Array.from({ length: 30 }, (_, index) => ({
    date: new Date(Date.UTC(2026, 10, 23 + index)).toISOString().slice(0, 10),
    sessions: 1,
    discovered: index === 29 ? 4 : 0,
    reviewed: index === 29 ? 2 : 0,
    quizzes: 0,
  })),
};

describe('TrackerPage', () => {
  const getTrackerOverview = vi.fn();

  beforeEach(() => {
    getTrackerOverview.mockReset();
    TestBed.configureTestingModule({
      imports: [TrackerPage],
      providers: [
        provideRouter([]),
        { provide: LensApiService, useValue: { getTrackerOverview } },
      ],
    });
  });

  it('shows saved totals and switches the daily chart without reloading the report', () => {
    getTrackerOverview.mockReturnValue(of(overview));
    const fixture = TestBed.createComponent(TrackerPage);
    fixture.detectChanges();
    const page: HTMLElement = fixture.nativeElement;

    expect(page.querySelector('[data-metric="sessions"] strong')?.textContent).toBe('34');
    expect(page.querySelector('[data-metric="sessions"]')?.textContent).toContain('Successful sign-ins');
    expect(page.querySelector('.report-note')?.textContent).toContain('Earlier browser visits (12)');
    expect(page.querySelector('[data-status="needsReview"] dd')?.textContent).toBe('3');
    expect(page.querySelectorAll('.bar')).toHaveLength(7);
    expect(page.querySelector('.activity .panel-heading strong')?.textContent).toBe('4');

    page.querySelector<HTMLButtonElement>('button[data-metric="reviewed"]')!.click();
    const period = [...page.querySelectorAll<HTMLButtonElement>('.periods button')].find(
      (button) => button.textContent.trim() === '30 days',
    )!;
    period.click();
    fixture.detectChanges();

    expect(page.querySelector('.activity')?.getAttribute('data-metric')).toBe('reviewed');
    expect(page.querySelector('.activity .panel-heading strong')?.textContent).toBe('2');
    expect(page.querySelectorAll('.bar')).toHaveLength(30);
    expect(page.querySelector('tbody tr:last-child')?.textContent).toMatch(/Dec 22, 2026\s*2/);
    expect(getTrackerOverview).toHaveBeenCalledTimes(1);
  });

  it('can retry a failed dashboard request', () => {
    getTrackerOverview
      .mockReturnValueOnce(throwError(() => new Error('Offline')))
      .mockReturnValue(of(overview));
    const fixture = TestBed.createComponent(TrackerPage);
    fixture.detectChanges();
    const page: HTMLElement = fixture.nativeElement;
    expect(page.querySelector('[role="alert"]')?.textContent).toContain('Could not load');
    page.querySelector<HTMLButtonElement>('button')!.click();
    fixture.detectChanges();
    expect(page.querySelector('#totals-title')?.textContent).toBe('All-time totals');
  });
});

import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { of, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  LensApiService,
  type QuizAnalysis,
  type QuizAnalysisTopic,
} from '../../../../core/services/lens-api.service';
import { LifePage } from './life-page';

const topic: QuizAnalysisTopic = {
  sourceKey: 'youtube:channel-id:cars',
  sourceName: 'Car care',
  videoId: 'battery',
  title: 'Battery care #cars',
  url: 'https://www.youtube.com/watch?v=battery',
  versionId: 4,
  latestPercentage: 50,
  completedAt: '2026-12-22T06:00:00.000Z',
  attemptCount: 3,
  canRetake: true,
};

const analysis: QuizAnalysis = {
  topic,
  attempts: [
    {
      attemptId: 'latest', versionId: 4, completedAt: topic.completedAt,
      percentage: 50, correctCount: 1, questionCount: 2,
    },
    {
      attemptId: 'first-on-version', versionId: 4, completedAt: '2026-12-21T06:00:00.000Z',
      percentage: 0, correctCount: 0, questionCount: 2,
    },
    {
      attemptId: 'different-version', versionId: 3, completedAt: '2026-12-20T06:00:00.000Z',
      percentage: 100, correctCount: 2, questionCount: 2,
    },
  ],
  missedQuestions: [
    {
      prompt: 'Which habit helps the battery?',
      selectedAnswer: 'Leave it empty.',
      correctAnswer: 'Avoid a full discharge.',
      evidence: { text: 'Avoid a full discharge.', startSeconds: 12, endSeconds: 18 },
    },
  ],
};

describe('LifePage', () => {
  const api = { listQuizAnalyses: vi.fn(), getQuizAnalysis: vi.fn(), listLifeDimensions: vi.fn() };

  beforeEach(() => {
    api.listQuizAnalyses.mockReset();
    api.getQuizAnalysis.mockReset();
    api.listLifeDimensions.mockReturnValue(of({ dimensions: [] }));
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'life', component: LifePage },
          { path: 'life/topic/:sourceKey/:videoId', component: LifePage },
        ]),
        { provide: LensApiService, useValue: api },
      ],
    });
  });

  it('opens one topic from the image grid and compares only its matching transcript version', async () => {
    api.listQuizAnalyses.mockReturnValue(
      of({ topics: [topic, { ...topic, videoId: 'brakes', title: 'Brake care' }] }),
    );
    api.getQuizAnalysis.mockReturnValue(of(analysis));
    const harness = await RouterTestingHarness.create('/life');
    const cards = harness.routeNativeElement!.querySelectorAll<HTMLAnchorElement>('.topic-card');
    expect(cards).toHaveLength(2);
    expect(cards[0].querySelector('img')?.src).toContain('/vi/battery/');
    expect(cards[0].textContent).toContain('50% latest');
    expect(api.getQuizAnalysis).not.toHaveBeenCalled();

    cards[0].click();
    await harness.fixture.whenStable();
    harness.detectChanges();
    const page = harness.routeNativeElement!;
    expect(api.getQuizAnalysis).toHaveBeenCalledExactlyOnceWith(topic.sourceKey, 'battery');
    expect(page.querySelector('#topic-title')?.textContent).toBe('Battery care');
    expect(page.querySelector('.metrics')?.textContent).toMatch(/Best on this version\s*50%/);
    expect(page.querySelector('.metrics')?.textContent).toContain('+50 pts');
    expect(page.querySelector('.attempt-list')?.textContent).toContain('Version 3');
    expect(page.querySelector('.missed-list')?.textContent).toContain('Leave it empty.');
    expect(page.querySelector('.missed-list a')?.getAttribute('href')).toContain('&t=12s');
    expect(page.textContent).not.toContain('Brake care');
  });

  it('shows how to get started when there are no completed quizzes', async () => {
    api.listQuizAnalyses.mockReturnValue(of({ topics: [] }));
    const harness = await RouterTestingHarness.create('/life');
    expect(harness.routeNativeElement!.querySelector('.topic-card')).toBeNull();
    expect(harness.routeNativeElement!.querySelector('a[href="/quiz"]')?.textContent).toContain('Go to Quiz');
  });

  it('returns users to Life when a linked result has been removed', async () => {
    api.getQuizAnalysis.mockReturnValue(throwError(() => ({ status: 404 })));
    const harness = await RouterTestingHarness.create('/life/topic/deleted/battery');
    const page = harness.routeNativeElement!;
    expect(page.querySelector('[role="alert"]')?.textContent).toContain('no longer has saved quiz results');
    expect(page.querySelector('a[href="/life"]')?.textContent).toContain('Back to Life');
    expect(page.querySelector('button')).toBeNull();
  });
});

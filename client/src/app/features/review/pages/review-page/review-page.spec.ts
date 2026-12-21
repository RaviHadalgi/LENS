import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  LensApiService,
  type ReviewQueueVideo,
  type SourceVideo,
} from '../../../../core/services/lens-api.service';
import { ReviewPage } from './review-page';

const pending: ReviewQueueVideo = {
  videoId: 'pending',
  title: 'Pending video',
  url: 'https://www.youtube.com/watch?v=pending',
  publishedAt: '2026-11-24T00:00:00Z',
  currentVersionId: null,
  status: 'needs-review',
  transcriptFetchStatus: 'available',
  sourceKeys: ['first', 'second'],
};

const skipped: ReviewQueueVideo = {
  ...pending,
  videoId: 'skipped',
  title: 'Skipped video',
  status: 'skipped',
  sourceKeys: ['second'],
};

const video: SourceVideo = {
  ...pending,
  discoveredAt: null,
  processedAt: null,
  claimCount: 1,
  transcriptLanguage: 'en',
  sourceStatements: [{ text: 'Original captions.', context: '', startSeconds: 12, endSeconds: 19 }],
};

describe('ReviewPage', () => {
  let fixture: ComponentFixture<ReviewPage>;
  let root: HTMLElement;
  const api = {
    listReviewQueue: vi.fn(),
    getSourceVideo: vi.fn(),
    processSourceVideo: vi.fn(),
    updateSourceVideoStatus: vi.fn(),
  };

  function clickButton(text: string): void {
    const button = Array.from(root.querySelectorAll('button')).find((button) =>
      button.textContent.trim().startsWith(text),
    );
    expect(button).toBeDefined();
    button!.click();
    fixture.detectChanges();
  }

  const visibleTitles = () =>
    Array.from(root.querySelectorAll<HTMLElement>('.review-card h3')).map((title) =>
      title.textContent.trim(),
    );

  beforeEach(async () => {
    vi.resetAllMocks();
    api.listReviewQueue.mockReturnValue(
      of({
        sources: [
          { sourceKey: 'first', name: 'First source' },
          { sourceKey: 'second', name: 'Second source' },
        ],
        videos: [pending, skipped],
      }),
    );
    await TestBed.configureTestingModule({
      imports: [ReviewPage],
      providers: [provideRouter([]), { provide: LensApiService, useValue: api }],
    }).compileComponents();
    fixture = TestBed.createComponent(ReviewPage);
    root = fixture.nativeElement as HTMLElement;
    fixture.detectChanges();
  });

  it('keeps the tabs separate and filters the active queue by source', () => {
    expect(visibleTitles()).toEqual(['Pending video']);
    expect(root.querySelector('.review-thumbnail img')?.getAttribute('src')).toContain(
      '/vi/pending/',
    );
    clickButton('First source');
    expect(visibleTitles()).toEqual(['Pending video']);

    const activeTab = root.querySelector('[role="tab"][aria-selected="true"]');
    activeTab!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    fixture.detectChanges();
    expect(visibleTitles()).toEqual([]);
    expect(root.querySelector('.review-empty h3')?.textContent).toBe('No skipped videos');

    clickButton('Second source');
    expect(visibleTitles()).toEqual(['Skipped video']);
    clickButton('To review');
    expect(visibleTitles()).toEqual(['Pending video']);
  });

  it('loads the selected source transcript and removes an approved video while preserving timestamps', async () => {
    api.getSourceVideo.mockReturnValue(of({ video }));
    api.processSourceVideo.mockReturnValue(of({ status: 'processed' }));
    clickButton('Second source');
    clickButton('Review transcript');
    await fixture.whenStable();
    fixture.detectChanges();
    expect(api.getSourceVideo).toHaveBeenCalledWith('second', 'pending');
    expect(root.querySelector<HTMLTextAreaElement>('textarea')?.value).toBe('Original captions.');
    expect(root.querySelector('.review-source-text a')?.getAttribute('href')).toContain('&t=12s');

    clickButton('Approve transcript');
    expect(api.processSourceVideo).toHaveBeenCalledWith(
      'second',
      'pending',
      'Original captions.',
      video.sourceStatements,
      'en',
    );
    expect(visibleTitles()).toEqual([]);
    expect(root.querySelector('[role="dialog"]')).toBeNull();
    const quizLink = root.querySelector<HTMLAnchorElement>('.review-feedback a')!;
    expect(quizLink.textContent.trim()).toBe('Take quiz');
    const quizUrl = new URL(quizLink.href);
    expect(quizUrl.pathname).toBe('/quiz');
    expect(quizUrl.searchParams.get('source')).toBe('second');
    expect(quizUrl.searchParams.get('topic')).toBe('pending');
    clickButton('Skipped');
    expect(visibleTitles()).toEqual(['Skipped video']);
  });

  it('moves a skipped video back to review and leaves the queue intact after a failed action', () => {
    api.updateSourceVideoStatus
      .mockReturnValueOnce(throwError(() => ({ error: { message: 'Try again.' } })))
      .mockReturnValueOnce(of({ status: 'skipped' }))
      .mockReturnValueOnce(of({ status: 'needs-review' }));
    clickButton('Skip video');
    expect(root.querySelector('[role="alert"]')?.textContent).toContain('Try again.');
    expect(visibleTitles()).toEqual(['Pending video']);

    clickButton('Skip video');
    expect(visibleTitles()).toEqual([]);
    clickButton('Skipped');
    expect(visibleTitles()).toEqual(['Pending video', 'Skipped video']);
    clickButton('Move to review');
    expect(api.updateSourceVideoStatus).toHaveBeenLastCalledWith(
      'first',
      'pending',
      'needs-review',
    );
    expect(visibleTitles()).toEqual(['Skipped video']);
    clickButton('To review');
    expect(visibleTitles()).toEqual(['Pending video']);
  });
});

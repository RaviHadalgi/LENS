import { DatePipe } from '@angular/common';
import { Component, computed, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { finalize, timeout } from 'rxjs';

import {
  LensApiService,
  type ReviewQueue,
  type ReviewQueueVideo,
  type ReviewVideoStatus,
  type SourceVideo,
} from '../../../../core/services/lens-api.service';
import { LensButton } from '../../../../shared/components/lens-button/lens-button';
import { LensModal } from '../../../../shared/components/lens-modal/lens-modal';
import {
  formatStatementTimestamp,
  getEditableTranscript,
  getPreservedTranscriptLanguage,
  getStatementSourceUrl,
  getUnchangedTranscriptSegments,
  getVideoThumbnail,
  getVideoTitle,
  hideBrokenThumbnail,
  maxTranscriptLength,
} from '../../../sources/source-video';

@Component({
  selector: 'app-review-page',
  imports: [DatePipe, FormsModule, RouterLink, LensButton, LensModal],
  templateUrl: './review-page.html',
  styleUrl: './review-page.css',
})
export class ReviewPage implements OnInit {
  private readonly api = inject(LensApiService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly queue = signal<ReviewQueue>({ sources: [], videos: [] });

  readonly tab = signal<ReviewVideoStatus>('needs-review');
  readonly selectedSourceKey = signal<string | null>(null);
  readonly loading = signal(false);
  readonly queueError = signal('');
  readonly feedback = signal<{
    error: boolean;
    message: string;
    quiz?: { source: string; topic: string };
  } | null>(null);
  readonly pendingIds = signal<ReadonlySet<string>>(new Set());
  readonly editor = signal<{ item: ReviewQueueVideo; sourceKey: string } | null>(null);
  readonly transcriptVideo = signal<SourceVideo | null>(null);
  readonly reviewText = signal('');
  readonly editorError = signal('');

  readonly maxTranscriptLength = maxTranscriptLength;
  readonly formatStatementTimestamp = formatStatementTimestamp;
  readonly getStatementSourceUrl = getStatementSourceUrl;
  readonly getVideoThumbnail = getVideoThumbnail;
  readonly getVideoTitle = getVideoTitle;
  readonly hideBrokenThumbnail = hideBrokenThumbnail;

  readonly counts = computed(() => {
    const counts = { 'needs-review': 0, skipped: 0 };
    for (const video of this.queue().videos) counts[video.status]++;
    return counts;
  });
  private readonly tabVideos = computed(() =>
    this.queue().videos.filter((video) => video.status === this.tab()),
  );
  private readonly sourceNames = computed(
    () => new Map(this.queue().sources.map((source) => [source.sourceKey, source.name])),
  );
  readonly sourceFilters = computed(() => {
    const counts = new Map<string, number>();
    for (const video of this.tabVideos()) {
      for (const sourceKey of video.sourceKeys) {
        counts.set(sourceKey, (counts.get(sourceKey) ?? 0) + 1);
      }
    }
    return this.queue().sources.map((source) => ({
      ...source,
      count: counts.get(source.sourceKey) ?? 0,
    }));
  });
  readonly visibleVideos = computed(() => {
    const sourceKey = this.selectedSourceKey();
    return sourceKey
      ? this.tabVideos().filter((video) => video.sourceKeys.includes(sourceKey))
      : this.tabVideos();
  });
  readonly selectedSourceName = computed(() => {
    const sourceKey = this.selectedSourceKey();
    return sourceKey ? (this.sourceNames().get(sourceKey) ?? 'Selected source') : 'All sources';
  });

  ngOnInit(): void {
    this.loadQueue();
  }

  loadQueue(): void {
    if (this.loading() || this.pendingIds().size) return;
    this.loading.set(true);
    this.queueError.set('');
    this.feedback.set(null);
    this.api
      .listReviewQueue()
      .pipe(
        timeout(10_000),
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.loading.set(false)),
      )
      .subscribe({
        next: (queue) => {
          this.queue.set(queue);
          if (!this.sourceNames().has(this.selectedSourceKey() ?? '')) {
            this.selectedSourceKey.set(null);
          }
        },
        error: () => this.queueError.set('Could not load the review queue. Try refreshing.'),
      });
  }

  sourceLabel(video: ReviewQueueVideo): string {
    const names = this.sourceNames();
    return video.sourceKeys
      .map((sourceKey) => names.get(sourceKey))
      .filter(Boolean)
      .join(' · ');
  }

  navigateTabs(
    event: KeyboardEvent,
    toReview: HTMLButtonElement,
    skipped: HTMLButtonElement,
  ): void {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const selectReview = event.key === 'Home' || (event.key !== 'End' && this.tab() === 'skipped');
    this.tab.set(selectReview ? 'needs-review' : 'skipped');
    (selectReview ? toReview : skipped).focus();
  }

  openReview(item: ReviewQueueVideo): void {
    if (this.pendingIds().has(item.videoId)) return;
    const selection = { item, sourceKey: this.selectedSourceKey() ?? item.sourceKeys[0] };
    this.editor.set(selection);
    this.transcriptVideo.set(null);
    this.reviewText.set('');
    this.editorError.set('');
    this.api
      .getSourceVideo(selection.sourceKey, item.videoId)
      .pipe(timeout(10_000), takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ video }) => {
          if (this.editor() !== selection) return;
          if (video.status !== 'needs-review') {
            this.updateQueueVideo(item, video.status, video);
            this.editorError.set('This video has left the review queue.');
            return;
          }
          this.transcriptVideo.set(video);
          this.reviewText.set(getEditableTranscript(video));
        },
        error: () => {
          if (this.editor() === selection) {
            this.editorError.set(
              'Could not load this transcript. Close and reopen the review to try again.',
            );
          }
        },
      });
  }

  closeReview(): void {
    const selection = this.editor();
    if (selection && this.pendingIds().has(selection.item.videoId)) return;
    this.editor.set(null);
    this.transcriptVideo.set(null);
    this.reviewText.set('');
  }

  approveTranscript(): void {
    const selection = this.editor();
    const video = this.transcriptVideo();
    const transcript = this.reviewText();
    if (!selection || !video || this.pendingIds().has(video.videoId)) return;
    if (!transcript.trim() || transcript.length > maxTranscriptLength) return;

    this.setPending(video.videoId, true);
    this.editorError.set('');
    const segments = getUnchangedTranscriptSegments(video, transcript);
    this.api
      .processSourceVideo(
        selection.sourceKey,
        video.videoId,
        transcript,
        segments,
        segments ? getPreservedTranscriptLanguage(video) : undefined,
      )
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.setPending(video.videoId, false)),
      )
      .subscribe({
        next: () => {
          this.updateQueueVideo(selection.item, 'processed');
          this.editor.set(null);
          this.transcriptVideo.set(null);
          this.reviewText.set('');
          this.feedback.set({
            error: false,
            message: 'Transcript approved.',
            quiz: { source: selection.sourceKey, topic: video.videoId },
          });
        },
        error: (error) => {
          if (error.status === 422) this.updateQueueVideo(selection.item, 'failed');
          this.editorError.set(
            error?.error?.message ?? 'Could not approve this transcript. Try again.',
          );
        },
      });
  }

  changeStatus(item: ReviewQueueVideo, status: ReviewVideoStatus): void {
    if (this.pendingIds().has(item.videoId)) return;
    const sourceKey = this.selectedSourceKey() ?? item.sourceKeys[0];
    this.setPending(item.videoId, true);
    this.feedback.set(null);
    this.api
      .updateSourceVideoStatus(sourceKey, item.videoId, status)
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.setPending(item.videoId, false)),
      )
      .subscribe({
        next: (result) => {
          this.updateQueueVideo(item, result.status, result.video);
          this.feedback.set({
            error: false,
            message: status === 'skipped' ? 'Video skipped.' : 'Video moved to To review.',
          });
        },
        error: (error) =>
          this.feedback.set({
            error: true,
            message: error?.error?.message ?? 'Could not update this video. Try again.',
          }),
      });
  }

  private updateQueueVideo(
    item: ReviewQueueVideo,
    status: SourceVideo['status'],
    updated?: SourceVideo,
  ): void {
    this.queue.update(({ sources, videos }) => ({
      sources,
      videos:
        status === 'needs-review' || status === 'skipped'
          ? videos.map((video) =>
              video.videoId === item.videoId
                ? {
                    ...video,
                    status,
                    currentVersionId: updated ? updated.currentVersionId : video.currentVersionId,
                    transcriptFetchStatus: updated
                      ? updated.transcriptFetchStatus
                      : video.transcriptFetchStatus,
                  }
                : video,
            )
          : videos.filter((video) => video.videoId !== item.videoId),
    }));
  }

  private setPending(videoId: string, pending: boolean): void {
    this.pendingIds.update((current) => {
      const ids = new Set(current);
      if (pending) ids.add(videoId);
      else ids.delete(videoId);
      return ids;
    });
  }
}

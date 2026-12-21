import { ChangeDetectorRef, Component, inject, OnDestroy, OnInit } from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { map, switchMap, timeout } from 'rxjs';

import { LensModal } from '../../../../shared/components/lens-modal/lens-modal';
import { LensCard } from '../../../../shared/components/lens-card/lens-card';
import { LensBadge } from '../../../../shared/components/lens-badge/lens-badge';
import { LensFormField } from '../../../../shared/components/lens-form-field/lens-form-field';
import { LensButton } from '../../../../shared/components/lens-button/lens-button';
import { LensToast } from '../../../../shared/components/lens-toast/lens-toast';
import { LensApiService } from '../../../../core/services/lens-api.service';

import type {
  SourceType,
  SourceBackfill,
  SourceProfile,
  AnalyzeSourceResponse,
  SourceStatement,
  SourceVideo,
} from '../../../../core/services/lens-api.service';

type AddSourceStep = 'input' | 'analyzing' | 'error' | 'profile' | 'editing' | 'processing';

type IdentityStatus = 'high-confidence' | 'needs-review';

interface Source {
  sourceKey: string;
  name: string;
  sourceType?: SourceType;
  perspective: string;
  contentCount: number;
  conceptCount: number;
  status: 'verified' | 'review';
}

interface VideoWeek {
  key: string;
  weekStart: string | null;
  weekEnd: string | null;
  videos: SourceVideo[];
}

interface CreatorProfile extends SourceProfile {
  sourceType: SourceType;
  sourceUrl: string;
  avatarUrl: string | null;
  youtubeDetails?: AnalyzeSourceResponse['metadata'];
  youtubeChannel?: AnalyzeSourceResponse['channel'];

  identityStatus: IdentityStatus;
}

@Component({
  selector: 'app-sources-page',
  imports: [
    FormsModule,
    LensModal,
    LensButton,
    LensToast,
    LensFormField,
    LensBadge,
    LensCard,
    DatePipe,
    DecimalPipe,
  ],
  templateUrl: './sources-page.html',
  styleUrl: './sources-page.css',
})
export class SourcesPage implements OnInit, OnDestroy {
  showAddSource = false;

  selectedType: SourceType = 'channel';

  sourceUrl = '';

  addSourceStep: AddSourceStep = 'input';

  analysisError = '';
  avatarImageFailed = false;

  private readonly api = inject(LensApiService);
  private readonly changeDetector = inject(ChangeDetectorRef);
  readonly updatingVideoIds = new Set<string>();
  processingVideoId: string | null = null;
  processingTranscript = '';
  processingError = '';
  readonly maxTranscriptLength = 200_000;
  processingToast: { videoId: string; message: string } | null = null;
  private processingToastTimer: ReturnType<typeof setTimeout> | null = null;
  readonly expandedTranscriptVideoIds = new Set<string>();
  private readonly summaryTabVideoIds = new Set<string>();
  readonly maxSummaryLength = 12_000;
  summaryEditor: { videoId: string; text: string; error: string } | null = null;
  videoPendingTranscriptDeletion: SourceVideo | null = null;
  deletingTranscript = false;
  deleteTranscriptError = '';

  selectedBackfill: SourceBackfill = 'recent';
  savingSource = false;
  editingSourceKey: string | null = null;
  private originalProfile: CreatorProfile | null = null;

  creatorProfile: CreatorProfile | null = null;

  sources: Source[] = [];
  sourcesLoading = false;
  sourcesError = '';
  readonly sourcesPerPage = 3;
  sourceLibraryPage = 1;

  selectedSource: Source | null = null;
  showDeleteSource = false;
  sourcePendingDeletion: Source | null = null;
  deletingSource = false;
  deleteSourceError = '';
  fetchingLatestSourceKey: string | null = null;
  fetchLatestMessage = '';
  fetchLatestError = '';

  sourceVideos: SourceVideo[] = [];
  sourceVideosLoading = false;
  sourceVideosError = '';
  currentVideoWeekIndex = 0;
  loadingOlderVideoWeek = false;
  videoWeekLoadAttempt = 0;
  videoWeekError = '';
  olderVideoWeeksExhausted = false;

  ngOnInit(): void {
    this.loadSources();
  }

  ngOnDestroy(): void {
    if (this.processingToastTimer) {
      clearTimeout(this.processingToastTimer);
    }
  }

  get sourceLibraryPageCount(): number {
    return Math.max(1, Math.ceil(this.sources.length / this.sourcesPerPage));
  }

  get sourceLibraryPages(): number[] {
    return Array.from({ length: this.sourceLibraryPageCount }, (_, index) => index + 1);
  }

  get visibleSources(): Source[] {
    const firstIndex = (this.sourceLibraryPage - 1) * this.sourcesPerPage;
    return this.sources.slice(firstIndex, firstIndex + this.sourcesPerPage);
  }

  showSourcePage(page: number): void {
    if (!Number.isInteger(page)) return;
    this.sourceLibraryPage = Math.max(1, Math.min(page, this.sourceLibraryPageCount));
  }

  updateSourceVideoStatus(video: SourceVideo, status: 'needs-review' | 'skipped'): void {
    const source = this.selectedSource;

    if (!source || this.updatingVideoIds.has(video.videoId)) {
      return;
    }

    this.updatingVideoIds.add(video.videoId);
    this.changeDetector.detectChanges();

    this.api.updateSourceVideoStatus(source.sourceKey, video.videoId, status).subscribe({
      next: (result) => {
        const isCurrentSource = this.selectedSource?.sourceKey === source.sourceKey;
        const current = isCurrentSource
          ? (this.sourceVideos.find((item) => item.videoId === video.videoId) ?? video)
          : video;
        if (result.video) {
          Object.assign(current, result.video);
        } else {
          current.status = result.status;
        }
        if (
          isCurrentSource &&
          current.status === 'needs-review' &&
          current.transcriptFetchStatus === 'available' &&
          current.sourceStatements.length
        ) {
          this.expandedTranscriptVideoIds.add(current.videoId);
        }
        this.updatingVideoIds.delete(video.videoId);
        this.changeDetector.detectChanges();
      },

      error: (error) => {
        console.error('Failed to update source video status:', error);
        this.updatingVideoIds.delete(video.videoId);
        this.changeDetector.detectChanges();
      },
    });
  }

  openVideoProcessing(video: SourceVideo): void {
    this.processingVideoId = video.videoId;
    this.processingTranscript = this.getEditableTranscript(video);
    this.processingError = '';
  }

  cancelVideoProcessing(): void {
    this.processingVideoId = null;
    this.processingTranscript = '';
    this.processingError = '';
  }

  processSourceVideo(video: SourceVideo): void {
    const source = this.selectedSource;

    const transcript = this.processingTranscript;

    if (!source || !transcript.trim() || this.updatingVideoIds.has(video.videoId)) {
      this.processingError = transcript.trim()
        ? ''
        : 'Paste the available transcript or source text first.';
      return;
    }
    if (transcript.length > this.maxTranscriptLength) return;

    this.updatingVideoIds.add(video.videoId);
    this.changeDetector.detectChanges();

    this.processingError = '';
    const preservedSegments =
      video.sourceStatements.length > 0 && transcript === this.getEditableTranscript(video)
        ? video.sourceStatements
        : undefined;

    const processingRequest = preservedSegments
      ? this.api.processSourceVideo(
          source.sourceKey,
          video.videoId,
          transcript,
          preservedSegments,
          this.getPreservedTranscriptLanguage(video),
        )
      : this.api.processSourceVideo(source.sourceKey, video.videoId, transcript);

    processingRequest.subscribe({
      next: (result) => {
        video.status = 'processed';
        video.currentVersionId = result.versionId;
        video.claimCount = result.claimCount;
        video.sourceStatements = preservedSegments ?? this.buildSourceStatements(transcript);
        video.processedAt = new Date().toISOString();
        this.showProcessingToast(
          video.videoId,
          result.status === 'unchanged'
            ? 'No content change found. The existing version was kept.'
            : `Transcript saved · ${result.claimCount} source ${result.claimCount === 1 ? 'statement' : 'statements'} · Version ${result.versionId}`,
        );
        this.updatingVideoIds.delete(video.videoId);
        this.processingVideoId = null;
        this.processingTranscript = '';
        this.changeDetector.detectChanges();
      },

      error: (error) => {
        console.error('Failed to process source video:', error);
        video.status = error?.status === 422 ? 'failed' : video.status;
        this.processingError = error?.error?.message ?? 'LENS could not process this transcript.';
        this.updatingVideoIds.delete(video.videoId);
        this.changeDetector.detectChanges();
      },
    });
  }

  formatStatementTimestamp(statement: SourceStatement): string | null {
    if (statement.startSeconds === null) {
      return null;
    }

    const start = this.formatSeconds(statement.startSeconds);

    if (statement.endSeconds === null) {
      return start;
    }

    return `${start}–${this.formatSeconds(statement.endSeconds)}`;
  }

  formatStatementContext(statement: SourceStatement): string | null {
    const languagePrefix = 'Transcript language:';

    if (!statement.context.startsWith(languagePrefix)) {
      return statement.context || null;
    }

    const language = statement.context.slice(languagePrefix.length).trim();
    return language && language !== 'und' ? `Language: ${language.toUpperCase()}` : null;
  }

  getVideoThumbnail(videoId: string): string {
    return `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/mqdefault.jpg`;
  }

  hideBrokenThumbnail(event: Event): void {
    const image = event.target;

    if (image instanceof HTMLImageElement) {
      image.hidden = true;
    }
  }

  getVideoTitle(title: string | null): string {
    if (!title) {
      return 'Untitled video';
    }

    const withoutHashtags = title
      .replace(/(^|\s)#[\p{L}\p{N}_-]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return withoutHashtags || title;
  }

  getVideoHashtags(title: string | null): string[] {
    return title?.match(/(^|\s)#[\p{L}\p{N}_-]+/gu)?.map((tag) => tag.trim()) ?? [];
  }

  getVideoStatusLabel(status: SourceVideo['status']): string {
    switch (status) {
      case 'needs-review':
        return 'Needs review';
      case 'processed':
        return 'Processed';
      case 'failed':
        return 'Failed';
      case 'processing':
        return 'Processing';
      case 'skipped':
        return 'Skipped';
      default:
        return 'Discovered';
    }
  }

  getVideoStatusTone(
    status: SourceVideo['status'],
  ): 'neutral' | 'info' | 'success' | 'warning' | 'danger' {
    switch (status) {
      case 'needs-review':
        return 'warning';
      case 'processed':
        return 'success';
      case 'failed':
        return 'danger';
      case 'processing':
        return 'info';
      default:
        return 'neutral';
    }
  }

  getStatementSourceUrl(video: SourceVideo, statement: SourceStatement): string {
    if (statement.startSeconds === null) {
      return video.url;
    }

    const separator = video.url.includes('?') ? '&' : '?';
    return `${video.url}${separator}t=${Math.floor(statement.startSeconds)}s`;
  }

  dismissProcessingToast(): void {
    if (this.processingToastTimer) {
      clearTimeout(this.processingToastTimer);
      this.processingToastTimer = null;
    }

    this.processingToast = null;
  }

  private showProcessingToast(videoId: string, message: string): void {
    this.dismissProcessingToast();
    this.processingToast = { videoId, message };
    this.processingToastTimer = setTimeout(() => {
      this.processingToast = null;
      this.processingToastTimer = null;
      this.changeDetector.detectChanges();
    }, 4_000);
  }

  toggleTranscript(videoId: string): void {
    if (this.expandedTranscriptVideoIds.has(videoId)) {
      this.expandedTranscriptVideoIds.delete(videoId);
    } else {
      this.expandedTranscriptVideoIds.add(videoId);
    }

    this.changeDetector.detectChanges();
  }

  isTranscriptExpanded(videoId: string): boolean {
    return this.expandedTranscriptVideoIds.has(videoId);
  }

  getKnowledgeTab(video: SourceVideo): 'summary' | 'transcript' {
    return video.youtubeSummary &&
      (this.summaryTabVideoIds.has(video.videoId) || !video.sourceStatements.length)
      ? 'summary'
      : 'transcript';
  }

  selectKnowledgeTab(videoId: string, tab: 'summary' | 'transcript'): void {
    if (tab === 'summary') {
      this.summaryTabVideoIds.add(videoId);
    } else {
      this.summaryTabVideoIds.delete(videoId);
    }
  }

  navigateKnowledgeTabs(event: KeyboardEvent, video: SourceVideo): void {
    if (!video.youtubeSummary || !video.sourceStatements.length) return;

    const tabs = (event.currentTarget as HTMLElement).querySelectorAll<HTMLButtonElement>(
      '[role="tab"]',
    );
    const current = this.getKnowledgeTab(video);
    let next: 'summary' | 'transcript';
    switch (event.key) {
      case 'Home':
        next = 'summary';
        break;
      case 'End':
        next = 'transcript';
        break;
      case 'ArrowLeft':
      case 'ArrowRight':
        next = current === 'summary' ? 'transcript' : 'summary';
        break;
      default:
        return;
    }
    event.preventDefault();
    this.selectKnowledgeTab(video.videoId, next);
    tabs[next === 'summary' ? 0 : 1]?.focus();
  }

  openYouTubeSummary(video: SourceVideo): void {
    this.summaryEditor = { videoId: video.videoId, text: video.youtubeSummary ?? '', error: '' };
  }

  saveYouTubeSummary(video: SourceVideo): void {
    const sourceKey = this.selectedSource?.sourceKey;
    const editor = this.summaryEditor;
    const videoId = video.videoId;
    if (!sourceKey || editor?.videoId !== videoId || this.updatingVideoIds.has(videoId)) return;

    const summary = editor.text.trim() ? editor.text : null;
    if (summary === (video.youtubeSummary ?? null) || editor.text.length > this.maxSummaryLength)
      return;

    editor.error = '';
    this.updatingVideoIds.add(videoId);
    this.api.saveSourceVideoSummary(sourceKey, videoId, summary).subscribe({
      next: ({ youtubeSummary }) => {
        video.youtubeSummary = youtubeSummary;
        const current = this.sourceVideos.find((item) => item.videoId === videoId);
        if (current) current.youtubeSummary = youtubeSummary;

        if (this.summaryEditor === editor) {
          this.summaryEditor = null;
          this.selectKnowledgeTab(videoId, youtubeSummary ? 'summary' : 'transcript');
          if (youtubeSummary) this.expandedTranscriptVideoIds.add(videoId);
        }
        this.updatingVideoIds.delete(videoId);
        this.changeDetector.markForCheck();
      },
      error: (error) => {
        editor.error = error?.error?.message ?? 'LENS could not save this summary. Try again.';
        this.updatingVideoIds.delete(videoId);
        this.changeDetector.markForCheck();
      },
    });
  }

  openDeleteTranscriptConfirmation(video: SourceVideo): void {
    this.videoPendingTranscriptDeletion = video;
    this.deleteTranscriptError = '';
  }

  cancelDeleteTranscript(): void {
    if (this.deletingTranscript) {
      return;
    }

    this.videoPendingTranscriptDeletion = null;
    this.deleteTranscriptError = '';
  }

  confirmDeleteTranscript(): void {
    const source = this.selectedSource;
    const video = this.videoPendingTranscriptDeletion;

    if (!source || !video || this.deletingTranscript) {
      return;
    }

    this.deletingTranscript = true;
    this.deleteTranscriptError = '';

    this.api.deleteSourceVideoTranscript(source.sourceKey, video.videoId).subscribe({
      next: () => {
        video.status = 'needs-review';
        video.currentVersionId = null;
        video.processedAt = null;
        video.claimCount = 0;
        video.sourceStatements = [];
        video.transcriptFetchStatus = 'removed';
        video.transcriptLanguage = null;
        video.transcriptProvider = null;
        video.transcriptFetchedAt = null;
        if (this.processingToast?.videoId === video.videoId) {
          this.dismissProcessingToast();
        }
        this.expandedTranscriptVideoIds.delete(video.videoId);

        if (this.processingVideoId === video.videoId) {
          this.cancelVideoProcessing();
        }

        this.deletingTranscript = false;
        this.videoPendingTranscriptDeletion = null;
        this.changeDetector.detectChanges();
      },

      error: (error) => {
        console.error('Failed to delete saved transcript:', error);
        this.deletingTranscript = false;
        this.deleteTranscriptError =
          error?.error?.message ?? 'LENS could not delete this transcript. Please try again.';
        this.changeDetector.detectChanges();
      },
    });
  }

  private loadSources(selectSourceKey?: string, importMessage?: string | null): void {
    this.sourcesLoading = true;
    this.sourcesError = '';

    this.api.listSources().subscribe({
      next: (result) => {
        this.sources = result.sources.map((source) => ({
          sourceKey: source.sourceKey,
          name:
            source.displayName ||
            source.handle?.replace(/^@/, '') ||
            source.externalId ||
            source.url,
          sourceType: source.sourceType,
          perspective: `YouTube ${source.sourceType}`,
          contentCount: source.contentCount,
          conceptCount: 0,
          status: source.status === 'active' ? 'verified' : 'review',
        }));

        this.sourcesLoading = false;
        const selectedIndex = this.sources.findIndex(
          (source) => source.sourceKey === selectSourceKey,
        );
        this.showSourcePage(
          selectedIndex >= 0
            ? Math.floor(selectedIndex / this.sourcesPerPage) + 1
            : this.sourceLibraryPage,
        );
        if (selectedIndex >= 0) {
          this.selectSource(this.sources[selectedIndex]);
          if (importMessage) this.fetchLatestMessage = importMessage;
        }
        this.changeDetector.detectChanges();
      },

      error: (error) => {
        console.error('Failed to load sources:', error);

        this.sourcesLoading = false;
        this.sourcesError = 'Unable to load your sources. Confirm the server is running.';

        this.changeDetector.detectChanges();
      },
    });
  }

  get modalTitle(): string {
    switch (this.addSourceStep) {
      case 'input':
        return 'Add a source';

      case 'analyzing':
        return 'Analyzing source';

      case 'error':
        return 'Unable to analyze source';

      case 'profile':
        return 'Review creator profile';

      case 'editing':
        return 'Edit creator profile';

      case 'processing':
        return 'Choose what to process';

      default:
        return 'LENS';
    }
  }

  selectSource(source: Source): void {
    this.selectedSource = source;
    this.sourceVideos = [];
    this.sourceVideosLoading = true;
    this.sourceVideosError = '';
    this.fetchLatestMessage = '';
    this.fetchLatestError = '';
    this.resetVideoWeekPagination();
    this.dismissProcessingToast();
    this.expandedTranscriptVideoIds.clear();
    this.summaryTabVideoIds.clear();
    this.summaryEditor = null;
    this.cancelVideoProcessing();
    this.cancelDeleteTranscript();

    this.api
      .listSourceVideos(source.sourceKey)
      .pipe(timeout(10_000))
      .subscribe({
        next: (result) => {
          if (this.selectedSource?.sourceKey !== source.sourceKey) {
            return;
          }

          this.sourceVideos = result.videos;
          this.sourceVideosLoading = false;
          this.changeDetector.detectChanges();
        },

        error: (error) => {
          console.error('Failed to load source content:', error);

          if (this.selectedSource?.sourceKey !== source.sourceKey) {
            return;
          }

          this.sourceVideosLoading = false;
          this.sourceVideosError = 'Unable to load this source’s content.';

          this.changeDetector.detectChanges();
        },
      });
  }

  get videoWeeks(): VideoWeek[] {
    const groups = new Map<string, VideoWeek>();

    for (const video of this.sourceVideos) {
      const published = video.publishedAt ? new Date(video.publishedAt) : null;
      const validDate = published && !Number.isNaN(published.getTime()) ? published : null;
      const weekStart = validDate ? this.startOfUtcWeek(validDate) : null;
      const key = weekStart?.toISOString().slice(0, 10) ?? 'undated';
      let group = groups.get(key);

      if (!group) {
        const weekEnd = weekStart ? new Date(weekStart) : null;
        weekEnd?.setUTCDate(weekEnd.getUTCDate() + 6);
        group = {
          key,
          weekStart: weekStart?.toISOString() ?? null,
          weekEnd: weekEnd?.toISOString() ?? null,
          videos: [],
        };
        groups.set(key, group);
      }

      group.videos.push(video);
    }

    return [...groups.values()]
      .map((week) => ({
        ...week,
        videos: [...week.videos].sort(
          (left, right) => this.videoTimestamp(right) - this.videoTimestamp(left),
        ),
      }))
      .sort((left, right) => {
        if (left.weekStart === null) return 1;
        if (right.weekStart === null) return -1;
        return right.weekStart.localeCompare(left.weekStart);
      });
  }

  get currentVideoWeek(): VideoWeek | null {
    return this.videoWeeks[this.currentVideoWeekIndex] ?? null;
  }

  get firstVideoDate(): string | null {
    return this.videoDateBoundary('first');
  }

  get latestVideoDate(): string | null {
    return this.videoDateBoundary('latest');
  }

  get isOlderWeekUnavailable(): boolean {
    return (
      this.olderVideoWeeksExhausted && this.currentVideoWeekIndex >= this.videoWeeks.length - 1
    );
  }

  showVideoWeek(index: number): void {
    if (
      this.loadingOlderVideoWeek ||
      !Number.isInteger(index) ||
      index < 0 ||
      index >= this.videoWeeks.length
    )
      return;
    this.currentVideoWeekIndex = index;
    this.videoWeekError = '';
  }

  positionWeekPicker(picker: HTMLDetailsElement, options: HTMLElement): void {
    if (!picker.open) return;
    const current = options.querySelector<HTMLElement>('[aria-current="true"]');
    if (!current) return;
    options.scrollTop = current.offsetTop - (options.clientHeight - current.offsetHeight) / 2;
  }

  dismissWeekPickerOnBlur(picker: HTMLDetailsElement, event: FocusEvent): void {
    if (event.relatedTarget instanceof Node && !picker.contains(event.relatedTarget)) {
      picker.open = false;
    }
  }

  closeWeekPicker(picker: HTMLDetailsElement): void {
    if (!picker.open) return;
    picker.open = false;
    picker.querySelector('summary')?.focus();
  }

  showOlderVideoWeek(): void {
    if (this.loadingOlderVideoWeek || this.fetchingLatestSourceKey !== null) {
      return;
    }

    if (this.currentVideoWeekIndex < this.videoWeeks.length - 1) {
      this.showVideoWeek(this.currentVideoWeekIndex + 1);
      return;
    }

    if (this.olderVideoWeeksExhausted) {
      return;
    }

    const source = this.selectedSource;
    const anchorWeek = this.currentVideoWeek?.key ?? null;

    if (!source || source.sourceType === 'video') {
      return;
    }

    this.loadingOlderVideoWeek = true;
    this.videoWeekLoadAttempt = 1;
    this.videoWeekError = '';
    this.loadMissingOlderVideoWeek(source.sourceKey, anchorWeek, 1);
  }

  private loadMissingOlderVideoWeek(
    sourceKey: string,
    anchorWeek: string | null,
    attempt: number,
  ): void {
    this.videoWeekLoadAttempt = attempt;
    this.api
      .syncSource(sourceKey, true)
      .pipe(
        switchMap((sync) =>
          this.api
            .listSourceVideos(sourceKey)
            .pipe(map((inventory) => ({ inventory, historyExhausted: sync.historyExhausted }))),
        ),
      )
      .subscribe({
        next: ({ inventory, historyExhausted }) => {
          if (this.selectedSource?.sourceKey !== sourceKey) {
            return;
          }

          this.sourceVideos = inventory.videos;
          this.selectedSource.contentCount = inventory.videos.length;
          this.olderVideoWeeksExhausted = historyExhausted === true;
          const anchorIndex = this.videoWeeks.findIndex((week) => week.key === anchorWeek);
          if (anchorIndex >= 0) this.currentVideoWeekIndex = anchorIndex;

          if (
            (anchorIndex >= 0 || anchorWeek === null) &&
            anchorIndex < this.videoWeeks.length - 1
          ) {
            this.currentVideoWeekIndex = anchorIndex + 1;
            this.loadingOlderVideoWeek = false;
            this.videoWeekLoadAttempt = 0;
            this.videoWeekError = '';
            this.changeDetector.detectChanges();
            return;
          }

          if (historyExhausted) {
            this.finishOlderWeekFailure('There are no older uploads available from YouTube.');
            return;
          }

          if (attempt < 3) {
            this.loadMissingOlderVideoWeek(sourceKey, anchorWeek, attempt + 1);
            return;
          }

          this.finishOlderWeekFailure(
            'YouTube did not provide an older week after 3 attempts.',
            historyExhausted !== false,
          );
        },
        error: () => {
          if (this.selectedSource?.sourceKey !== sourceKey) {
            return;
          }

          if (attempt < 3) {
            this.loadMissingOlderVideoWeek(sourceKey, anchorWeek, attempt + 1);
            return;
          }

          this.finishOlderWeekFailure(
            'LENS could not load the next week from YouTube after 3 attempts.',
          );
        },
      });
  }

  private finishOlderWeekFailure(message: string, exhausted = true): void {
    this.loadingOlderVideoWeek = false;
    this.videoWeekLoadAttempt = 0;
    this.olderVideoWeeksExhausted = exhausted;
    this.videoWeekError = message;
    this.changeDetector.detectChanges();
  }

  private resetVideoWeekPagination(): void {
    this.currentVideoWeekIndex = 0;
    this.loadingOlderVideoWeek = false;
    this.videoWeekLoadAttempt = 0;
    this.videoWeekError = '';
    this.olderVideoWeeksExhausted = false;
  }

  private startOfUtcWeek(date: Date): Date {
    const start = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
    const daysSinceMonday = (start.getUTCDay() + 6) % 7;
    start.setUTCDate(start.getUTCDate() - daysSinceMonday);
    return start;
  }

  private videoTimestamp(video: SourceVideo): number {
    const timestamp = video.publishedAt ? new Date(video.publishedAt).getTime() : Number.NaN;
    return Number.isNaN(timestamp) ? 0 : timestamp;
  }

  private videoDateBoundary(boundary: 'first' | 'latest'): string | null {
    const dated = this.sourceVideos
      .filter((video) => video.publishedAt && this.videoTimestamp(video) > 0)
      .sort((left, right) => this.videoTimestamp(left) - this.videoTimestamp(right));
    return boundary === 'first'
      ? (dated[0]?.publishedAt ?? null)
      : (dated.at(-1)?.publishedAt ?? null);
  }

  fetchLatestContent(source: Source): void {
    if (this.fetchingLatestSourceKey) {
      return;
    }

    this.fetchingLatestSourceKey = source.sourceKey;
    this.fetchLatestMessage = '';
    this.fetchLatestError = '';

    this.api
      .syncSource(source.sourceKey)
      .pipe(
        switchMap((sync) =>
          this.api
            .listSourceVideos(source.sourceKey)
            .pipe(map((inventory) => ({ sync, inventory }))),
        ),
      )
      .subscribe({
        next: ({ sync, inventory }) => {
          source.contentCount = inventory.videos.length;

          if (this.selectedSource?.sourceKey === source.sourceKey) {
            this.sourceVideos = inventory.videos;
            this.resetVideoWeekPagination();

            const newCount = sync.newVideos.length;
            this.fetchLatestMessage = newCount
              ? `${newCount} new ${newCount === 1 ? 'item' : 'items'} added. No duplicates were created.`
              : 'You already have the latest available content. No duplicates were created.';
          }
          this.fetchingLatestSourceKey = null;
          this.changeDetector.detectChanges();
        },

        error: (error) => {
          console.error('Failed to fetch latest source content:', error);
          this.fetchingLatestSourceKey = null;
          if (this.selectedSource?.sourceKey === source.sourceKey) {
            this.fetchLatestError =
              error?.error?.message ?? 'LENS could not fetch the latest content. Please try again.';
          }
          this.changeDetector.detectChanges();
        },
      });
  }

  openDeleteSourceConfirmation(source: Source): void {
    this.sourcePendingDeletion = source;
    this.deleteSourceError = '';
    this.showDeleteSource = true;
  }

  cancelDeleteSource(): void {
    if (this.deletingSource) {
      return;
    }

    this.showDeleteSource = false;
    this.sourcePendingDeletion = null;
    this.deleteSourceError = '';
  }

  confirmDeleteSource(): void {
    const source = this.sourcePendingDeletion;

    if (!source || this.deletingSource) {
      return;
    }

    this.deletingSource = true;
    this.deleteSourceError = '';

    this.api.deleteSource(source.sourceKey).subscribe({
      next: () => {
        this.sources = this.sources.filter((item) => item.sourceKey !== source.sourceKey);
        this.showSourcePage(this.sourceLibraryPage);

        if (this.selectedSource?.sourceKey === source.sourceKey) {
          this.selectedSource = null;
          this.summaryEditor = null;
          this.sourceVideos = [];
          this.sourceVideosError = '';
          this.sourceVideosLoading = false;
          this.cancelVideoProcessing();
          this.dismissProcessingToast();
          this.expandedTranscriptVideoIds.clear();
          this.cancelDeleteTranscript();
        }

        this.deletingSource = false;
        this.showDeleteSource = false;
        this.sourcePendingDeletion = null;
        this.changeDetector.detectChanges();
      },

      error: (error) => {
        console.error('Failed to delete source:', error);
        this.deletingSource = false;
        this.deleteSourceError =
          error?.error?.message ?? 'LENS could not remove this source. Please try again.';
        this.changeDetector.detectChanges();
      },
    });
  }

  get modalDescription(): string {
    switch (this.addSourceStep) {
      case 'input':
        return 'Start with a channel, playlist or individual video.';

      case 'analyzing':
        return 'LENS is identifying the creator and preparing a source profile.';

      case 'error':
        return 'The source was not analyzed. Check the message below and try again.';

      case 'profile':
        return 'LENS created a draft. Review it before adding the source.';

      case 'editing':
        return 'Correct anything LENS got wrong. Your classification remains separate.';

      case 'processing':
        return 'Select how much historical content LENS should analyze.';

      default:
        return '';
    }
  }

  openAddSource(): void {
    this.showAddSource = true;
    this.addSourceStep = 'input';
    this.sourceUrl = '';
    this.creatorProfile = null;
    this.editingSourceKey = null;
    this.originalProfile = null;
    this.analysisError = '';
    this.selectedType = 'channel';
    this.selectedBackfill = 'recent';
  }

  closeAddSource(): void {
    if (this.savingSource) return;
    this.showAddSource = false;
    this.sourceUrl = '';
    this.creatorProfile = null;
    this.editingSourceKey = null;
    this.originalProfile = null;
    this.analysisError = '';
    this.addSourceStep = 'input';
  }

  selectType(type: SourceType): void {
    this.selectedType = type;
  }

  selectBackfill(option: SourceBackfill): void {
    this.selectedBackfill = option;
  }

  analyzeSource(): void {
    const url = this.sourceUrl.trim();

    if (!url) {
      return;
    }

    this.addSourceStep = 'analyzing';
    this.analysisError = '';

    this.api
      .analyzeSource(url)
      .pipe(timeout(15_000))
      .subscribe({
        next: (result) => {
          this.handleSourceAnalysis(result);
        },

        error: (error) => {
          console.error('Source analysis failed:', error);

          this.analysisError =
            'LENS did not receive a usable response. Confirm the server is running, then try again.';

          this.addSourceStep = 'error';
          this.changeDetector.detectChanges();
        },
      });
  }

  private handleSourceAnalysis(result: AnalyzeSourceResponse): void {
    if (result.status !== 'detected') {
      console.warn('Source could not be detected:', result);

      this.analysisError =
        result.status === 'unsupported'
          ? 'This source is not supported yet. Use a YouTube channel, playlist, or video URL.'
          : 'Enter a complete, valid source URL and try again.';

      this.addSourceStep = 'error';
      this.changeDetector.detectChanges();

      return;
    }

    if (result.type === 'channel' || result.type === 'playlist' || result.type === 'video') {
      this.selectedType = result.type;
    }

    this.creatorProfile = this.buildDraftCreatorProfile(result);
    this.sourceUrl = result.url;
    this.addSourceStep = 'profile';

    this.changeDetector.detectChanges();
  }

  returnToSourceInput(): void {
    this.analysisError = '';
    this.addSourceStep = 'input';
  }

  confirmProfile(): void {
    if (!this.creatorProfile) {
      return;
    }

    this.addSourceStep = 'processing';
  }

  editProfile(): void {
    if (!this.creatorProfile) {
      return;
    }

    this.originalProfile = { ...this.creatorProfile };
    this.addSourceStep = 'editing';
  }

  editSavedSource(source: Source): void {
    this.openAddSource();
    this.editingSourceKey = source.sourceKey;
    this.addSourceStep = 'analyzing';
    this.api.getSource(source.sourceKey).subscribe({
      next: ({ source: account }) => {
        if (this.editingSourceKey !== source.sourceKey) return;
        this.creatorProfile = {
          name: source.name,
          selfDescription: '',
          education: '',
          professionalExperience: '',
          relevantExpertise: '',
          perspective: '',
          evidenceStyle: '',
          userPerspective: '',
          userRelevantFor: '',
          userNotes: '',
          ...account.profile,
          sourceType: account.sourceType,
          sourceUrl: account.url,
          avatarUrl: null,
          identityStatus: 'needs-review',
        };
        this.addSourceStep = 'editing';
        this.changeDetector.detectChanges();
      },
      error: () => {
        if (this.editingSourceKey !== source.sourceKey) return;
        this.analysisError = 'Unable to load this source profile.';
        this.addSourceStep = 'error';
        this.changeDetector.detectChanges();
      },
    });
  }

  saveProfileEdits(): void {
    const profile = this.creatorProfile;
    if (!profile?.name.trim() || this.savingSource) {
      return;
    }
    const sourceKey = this.editingSourceKey;
    if (sourceKey) {
      this.savingSource = true;
      this.analysisError = '';
      this.api.updateSourceProfile(sourceKey, this.toSourceProfile(profile)).subscribe({
        next: ({ profile: saved }) => {
          this.savingSource = false;
          const source = this.sources.find((entry) => entry.sourceKey === sourceKey);
          if (source) source.name = saved.name;
          if (this.selectedSource?.sourceKey === sourceKey) this.selectedSource.name = saved.name;
          this.closeAddSource();
          this.changeDetector.detectChanges();
        },
        error: (error) => {
          this.savingSource = false;
          this.analysisError = error?.error?.message ?? 'Unable to save this source profile.';
          this.changeDetector.detectChanges();
        },
      });
      return;
    }
    this.originalProfile = null;
    this.addSourceStep = 'profile';
  }

  cancelProfileEdits(): void {
    if (this.editingSourceKey) {
      this.closeAddSource();
      return;
    }
    if (this.originalProfile) this.creatorProfile = this.originalProfile;
    this.originalProfile = null;
    this.addSourceStep = 'profile';
  }

  startProcessing(): void {
    if (!this.sourceUrl.trim() || this.savingSource) return;
    this.savingSource = true;
    this.analysisError = '';
    this.api
      .syncYouTubeChannel(this.sourceUrl.trim(), {
        backfill: this.selectedType === 'video' ? undefined : this.selectedBackfill,
        profile: this.creatorProfile ? this.toSourceProfile(this.creatorProfile) : undefined,
      })
      .subscribe({
        next: (result) => {
          this.savingSource = false;
          if (result.status !== 'completed') {
            this.analysisError = result.message ?? 'LENS could not import this YouTube source.';
            this.changeDetector.detectChanges();
            return;
          }

          this.loadSources(result.sourceKey ?? result.sync?.sourceId, result.message);
          this.closeAddSource();
          this.changeDetector.detectChanges();
        },

        error: (error) => {
          this.savingSource = false;
          this.analysisError =
            error?.error?.message ??
            'LENS could not import this YouTube source. Check the server and try again.';
          this.changeDetector.detectChanges();
        },
      });
  }

  private toSourceProfile(profile: CreatorProfile): SourceProfile {
    const {
      sourceType: _type,
      sourceUrl: _url,
      avatarUrl: _avatar,
      youtubeDetails: _details,
      youtubeChannel: _channel,
      identityStatus: _status,
      ...fields
    } = profile;
    return fields;
  }

  private buildDraftCreatorProfile(result: AnalyzeSourceResponse): CreatorProfile {
    const identity = result.creatorIdentity;
    const channel = result.channel;

    return {
      name: channel?.name ?? identity?.displayName ?? 'Creator identity not yet resolved',

      sourceType: this.selectedType,

      sourceUrl: result.url,

      avatarUrl: channel?.thumbnailUrl ?? result.metadata?.thumbnailUrl ?? null,
      youtubeDetails: result.metadata?.providerName === 'YouTube Data API' ? result.metadata : null,
      youtubeChannel: channel?.provider === 'YouTube Data API' ? channel : null,

      selfDescription:
        channel?.description ??
        identity?.basis ??
        'No creator information was returned by the source.',

      relevantExpertise: 'Not yet verified',

      education: 'Not provided or independently verified',

      professionalExperience: 'Not provided or independently verified',

      perspective: 'To be classified by you',

      evidenceStyle: 'To be assessed from source content',

      userPerspective: '',

      userRelevantFor: '',

      userNotes: '',

      identityStatus: identity?.status ?? 'needs-review',
    };
  }

  private buildSourceStatements(transcript: string): SourceStatement[] {
    return [
      {
        text: transcript,
        context: 'Transcript language: und',
        startSeconds: null,
        endSeconds: null,
      },
    ];
  }

  private getEditableTranscript(video: SourceVideo): string {
    return video.sourceStatements
      .map((statement) => statement.text.replace(/\r\n?/g, '\n'))
      .join('\n\n');
  }

  private getPreservedTranscriptLanguage(video: SourceVideo): string {
    const context = video.sourceStatements[0]?.context;
    const savedLanguage = context?.match(/^Transcript language:\s*(\S+)$/)?.[1];
    return savedLanguage ?? video.transcriptLanguage ?? 'und';
  }

  private formatSeconds(seconds: number): string {
    const totalSeconds = Math.max(0, Math.floor(seconds));
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const remainder = totalSeconds % 60;

    return hours > 0
      ? `${hours}:${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`
      : `${minutes}:${String(remainder).padStart(2, '0')}`;
  }
}

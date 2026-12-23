import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { describe, beforeEach, expect, it, vi } from 'vitest';

import { SourcesPage } from './sources-page';
import { LensApiService, type SourceVideo } from '../../../../core/services/lens-api.service';

describe('SourcesPage', () => {
  let fixture: ComponentFixture<SourcesPage>;
  let component: SourcesPage;

  const apiMock = {
    listSources: vi.fn(),
    listSourceCategories: () => of({ categories: [] }),
    getSource: vi.fn(),
    updateSourceProfile: vi.fn(),
    analyzeSource: vi.fn(),
    syncYouTubeChannel: vi.fn(),
    syncSource: vi.fn(),
    listSourceVideos: vi.fn(),
    updateSourceVideoStatus: vi.fn(),
    processSourceVideo: vi.fn(),
    deleteSourceVideoTranscript: vi.fn(),
    deleteSource: vi.fn(),
  };

  beforeEach(async () => {
    apiMock.syncYouTubeChannel.mockReset();
    apiMock.syncSource.mockReset();
    apiMock.listSourceVideos.mockReset();
    apiMock.updateSourceVideoStatus.mockReset();
    apiMock.processSourceVideo.mockReset();
    apiMock.deleteSourceVideoTranscript.mockReset();
    apiMock.deleteSource.mockReset();
    apiMock.syncYouTubeChannel.mockReturnValue(
      of({
        platform: 'youtube',
        type: 'channel',
        url: 'https://youtube.com/@OpenAI',
        channelId: 'UCXZCJLdBC09xxGZ6gcdrc6A',
        handle: '@OpenAI',
        feedUrl: null,
        status: 'completed',
        sync: null,
        discovered: [],
        skipped: [],
        newVideos: [],
        message: null,
      }),
    );
    apiMock.listSources.mockReset();
    apiMock.analyzeSource.mockReset();

    apiMock.listSources.mockReturnValue(
      of({
        sources: [],
      }),
    );

    await TestBed.configureTestingModule({
      imports: [SourcesPage],
      providers: [
        provideRouter([]),
        {
          provide: LensApiService,
          useValue: apiMock,
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(SourcesPage);
    component = fixture.componentInstance;

    fixture.detectChanges();
  });

  it('should create the page', () => {
    expect(component).toBeTruthy();
  });

  it('shows two category chips and reveals the remaining names without selecting the source', () => {
    component.sources = [{
      sourceKey: 'saved', name: 'Saved source', perspective: 'YouTube channel',
      status: 'verified', contentCount: 5, conceptCount: 0,
    }];
    const categories = ['Personal growth', 'Mental health', 'Relationships', 'Family', 'Life management']
      .map((name, index) => ({ id: index + 1, name, sourceKeys: ['saved'] }));
    component.updateCategories(categories.slice(0, 2));
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('.source-category-chips button')).toBeNull();

    component.updateCategories(categories);
    fixture.detectChanges();
    const chipRow = root.querySelector('.source-category-chips')!;
    expect(Array.from(chipRow.querySelectorAll(':scope > app-lens-badge'), (badge) => badge.textContent.trim()))
      .toEqual(['Personal growth', 'Mental health']);
    const overflow = chipRow.querySelector('app-source-category-overflow')!;
    const trigger = overflow.querySelector('button')!;
    expect(trigger.textContent.trim()).toBe('+3');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(overflow.querySelector('ul')).toBeNull();

    overflow.dispatchEvent(Object.assign(new Event('pointerenter'), { pointerType: 'mouse' }));
    fixture.detectChanges();
    expect(Array.from(overflow.querySelectorAll('li'), (item) => item.textContent.trim()))
      .toEqual(['Relationships', 'Family', 'Life management']);
    overflow.dispatchEvent(new Event('pointerleave'));
    fixture.detectChanges();
    expect(overflow.querySelector('ul')).toBeNull();

    const selectSource = vi.spyOn(component, 'selectSource');
    trigger.click();
    fixture.detectChanges();
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(selectSource).not.toHaveBeenCalled();
    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });

  it('should load sources from the API', () => {
    apiMock.listSources.mockReturnValue(
      of({
        sources: [
          {
            sourceKey: 'youtube:channel-id:test',
            platform: 'youtube',
            sourceType: 'channel',
            externalId: 'UCtest',
            url: 'https://youtube.com/@test',
            handle: '@test',
            status: 'active',
            lastCheckedAt: '2026-08-29T19:00:00.000Z',
            lastSuccessfulSyncAt: '2026-08-29T19:00:00.000Z',
            createdAt: '2026-08-29T18:00:00.000Z',
            updatedAt: '2026-08-29T19:00:00.000Z',
            contentCount: 5,
          },
        ],
      }),
    );

    component['loadSources']();

    expect(apiMock.listSources).toHaveBeenCalledTimes(2);
    expect(component.sources).toEqual([
      {
        sourceKey: 'youtube:channel-id:test',
        name: 'test',
        perspective: 'YouTube channel',
        sourceType: 'channel',
        contentCount: 5,
        conceptCount: 0,
        status: 'verified',
      },
    ]);
    expect(component.sourcesLoading).toBe(false);
    expect(component.sourcesError).toBe('');
  });

  it('should handle source loading errors', () => {
    apiMock.listSources.mockReturnValue(throwError(() => new Error('Server unavailable')));

    component['loadSources']();

    expect(component.sourcesLoading).toBe(false);
    expect(component.sourcesError).toBe(
      'Unable to load your sources. Confirm the server is running.',
    );
  });

  it('jumps to the last source library page and returns to a valid page after deletion', async () => {
    component.sources = Array.from({ length: 7 }, (_, index) => ({
      sourceKey: `source-${index + 1}`,
      name: `Creator ${index + 1}`,
      perspective: 'YouTube channel',
      contentCount: 0,
      conceptCount: 0,
      status: 'verified',
    }));
    const view = fixture.nativeElement as HTMLElement;
    const headings = () =>
      [...view.querySelectorAll('.source-grid h3')].map((h) => h.textContent?.trim());
    fixture.detectChanges();
    await fixture.whenStable();
    expect(headings()).toEqual(['Creator 1', 'Creator 2', 'Creator 3']);

    const picker = view.querySelector<HTMLSelectElement>('[aria-label="Jump to source page"]')!;
    picker.selectedIndex = 2;
    picker.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(headings()).toEqual(['Creator 7']);
    expect(apiMock.listSourceVideos).not.toHaveBeenCalled();

    apiMock.deleteSource.mockReturnValue(of({ status: 'deleted' }));
    component.openDeleteSourceConfirmation(component.sources[6]);
    component.confirmDeleteSource();
    expect(headings()).toEqual(['Creator 4', 'Creator 5', 'Creator 6']);
  });

  it('should open the Add Source flow with clean state', () => {
    component.sourceUrl = 'old-url';
    component.analysisError = 'old-error';
    component.selectedType = 'video';
    component.selectedBackfill = 'all';

    component.openAddSource();

    expect(component.showAddSource).toBe(true);
    expect(component.addSourceStep).toBe('input');
    expect(component.sourceUrl).toBe('');
    expect(component.creatorProfile).toBeNull();
    expect(component.analysisError).toBe('');
    expect(component.selectedType).toBe('channel');
    expect(component.selectedBackfill).toBe('recent');
  });

  it('should close the Add Source flow and reset state', () => {
    component.showAddSource = true;
    component.sourceUrl = 'https://youtube.com/@test';
    component.analysisError = 'error';
    component.addSourceStep = 'profile';

    component.closeAddSource();

    expect(component.showAddSource).toBe(false);
    expect(component.sourceUrl).toBe('');
    expect(component.creatorProfile).toBeNull();
    expect(component.analysisError).toBe('');
    expect(component.addSourceStep).toBe('input');
  });

  it('should not analyze an empty URL', () => {
    component.sourceUrl = '   ';

    component.analyzeSource();

    expect(apiMock.analyzeSource).not.toHaveBeenCalled();
    expect(component.addSourceStep).toBe('input');
  });

  it('should move to analyzing state and call the API', () => {
    component.sourceUrl = 'https://youtube.com/@OpenAI';

    apiMock.analyzeSource.mockReturnValue(
      of({
        status: 'unsupported',
        message: 'Unsupported source',
      }),
    );

    component.analyzeSource();

    expect(component.addSourceStep).toBe('error');
    expect(apiMock.analyzeSource).toHaveBeenCalledWith('https://youtube.com/@OpenAI');
  });

  it('should handle API analysis failures', () => {
    component.sourceUrl = 'https://youtube.com/@OpenAI';

    apiMock.analyzeSource.mockReturnValue(throwError(() => new Error('Network error')));

    component.analyzeSource();

    expect(component.addSourceStep).toBe('error');
    expect(component.analysisError).toBe(
      'LENS did not receive a usable response. Confirm the server is running, then try again.',
    );
  });

  it('should reset to source input when requested', () => {
    component.addSourceStep = 'error';
    component.analysisError = 'Something went wrong';

    component.returnToSourceInput();

    expect(component.addSourceStep).toBe('input');
    expect(component.analysisError).toBe('');
  });

  it('should select the requested source type', () => {
    component.selectType('video');

    expect(component.selectedType).toBe('video');
  });

  it('should select the requested backfill option', () => {
    component.selectBackfill('all');

    expect(component.selectedBackfill).toBe('all');
  });

  it('should not confirm a profile when no profile exists', () => {
    component.creatorProfile = null;
    component.addSourceStep = 'profile';

    component.confirmProfile();

    expect(component.addSourceStep).toBe('profile');
  });

  it('should move from profile to processing after confirmation', () => {
    component.creatorProfile = {
      name: 'OpenAI',
      sourceType: 'channel',
      sourceUrl: 'https://youtube.com/@OpenAI',
      avatarUrl: null,
      selfDescription: 'AI research and deployment',
      education: 'Not provided or independently verified',
      professionalExperience: 'Not provided or independently verified',
      relevantExpertise: 'Not yet verified',
      perspective: 'To be classified by you',
      evidenceStyle: 'To be assessed from source content',
      userPerspective: '',
      userRelevantFor: '',
      userNotes: '',
      identityStatus: 'high-confidence',
    };

    component.addSourceStep = 'profile';

    component.confirmProfile();

    expect(component.addSourceStep).toBe('processing');
  });

  it('should move into profile editing', () => {
    component.creatorProfile = {
      name: 'OpenAI',
      sourceType: 'channel',
      sourceUrl: 'https://youtube.com/@OpenAI',
      avatarUrl: null,
      selfDescription: 'AI research and deployment',
      education: 'Not provided or independently verified',
      professionalExperience: 'Not provided or independently verified',
      relevantExpertise: 'Not yet verified',
      perspective: 'To be classified by you',
      evidenceStyle: 'To be assessed from source content',
      userPerspective: '',
      userRelevantFor: '',
      userNotes: '',
      identityStatus: 'high-confidence',
    };

    component.editProfile();

    expect(component.addSourceStep).toBe('editing');
  });

  it('should return to profile after saving edits', () => {
    component.creatorProfile = {
      name: 'OpenAI',
      sourceType: 'channel',
      sourceUrl: 'https://youtube.com/@OpenAI',
      avatarUrl: null,
      selfDescription: 'AI research and deployment',
      education: 'Not provided or independently verified',
      professionalExperience: 'Not provided or independently verified',
      relevantExpertise: 'Not yet verified',
      perspective: 'To be classified by you',
      evidenceStyle: 'To be assessed from source content',
      userPerspective: '',
      userRelevantFor: '',
      userNotes: '',
      identityStatus: 'high-confidence',
    };

    component.addSourceStep = 'editing';

    component.saveProfileEdits();

    expect(component.addSourceStep).toBe('profile');
  });

  it('should cancel profile editing', () => {
    component.addSourceStep = 'editing';

    component.cancelProfileEdits();

    expect(component.addSourceStep).toBe('profile');
  });

  it('requests history import and closes the Add Source flow', () => {
    component.sourceUrl = 'https://youtube.com/@OpenAI';
    component.selectedType = 'channel';
    component.showAddSource = true;
    component.addSourceStep = 'processing';
    component.selectedBackfill = 'all';

    apiMock.analyzeSource.mockReturnValue(of());

    apiMock.syncYouTubeChannel = vi.fn().mockReturnValue(
      of({
        platform: 'youtube',
        type: 'channel',
        url: 'https://youtube.com/@OpenAI',
        channelId: 'UCXZCJLdBC09xxGZ6gcdrc6A',
        handle: '@OpenAI',
        feedUrl: 'https://www.youtube.com/feeds/videos.xml?channel_id=UCXZCJLdBC09xxGZ6gcdrc6A',
        status: 'completed',
        sync: null,
        discovered: [],
        skipped: [],
        newVideos: [],
        message: null,
      }),
    );

    component.startProcessing();

    expect(apiMock.syncYouTubeChannel).toHaveBeenCalledWith('https://youtube.com/@OpenAI', {
      backfill: 'all',
      profile: undefined,
    });

    expect(component.showAddSource).toBe(false);
    expect(component.addSourceStep).toBe('input');
  });

  it('saves a standalone video using the same source flow', () => {
    const url = 'https://youtu.be/aircAruvnKk';
    component.sourceUrl = url;
    component.selectedType = 'video';
    component.showAddSource = true;
    component.addSourceStep = 'processing';
    apiMock.syncYouTubeChannel.mockReturnValue(of({ status: 'completed', type: 'video' }));

    component.startProcessing();

    expect(apiMock.syncYouTubeChannel).toHaveBeenCalledWith(url, {
      backfill: undefined,
      profile: undefined,
    });
    expect(component.showAddSource).toBe(false);
  });

  it('reopens and updates a saved profile without importing the source again', () => {
    const source = {
      sourceKey: 'youtube:playlist:PLAYLIST',
      name: 'Original',
      perspective: 'YouTube playlist',
      contentCount: 2,
      conceptCount: 0,
      status: 'verified' as const,
    };
    component.sources = [source];
    apiMock.getSource.mockReturnValue(
      of({
        source: {
          sourceType: 'playlist',
          url: 'https://www.youtube.com/playlist?list=PLAYLIST',
          profile: { name: 'Original', userNotes: 'Remember this.' },
        },
      }),
    );
    apiMock.updateSourceProfile.mockReturnValue(
      of({
        sourceKey: source.sourceKey,
        profile: { name: 'Renamed' },
      }),
    );

    component.editSavedSource(source);
    expect(component.creatorProfile?.userNotes).toBe('Remember this.');
    component.creatorProfile!.name = 'Renamed';
    component.saveProfileEdits();

    expect(apiMock.updateSourceProfile).toHaveBeenCalledWith(
      source.sourceKey,
      expect.objectContaining({ name: 'Renamed', userNotes: 'Remember this.' }),
    );
    expect(source.name).toBe('Renamed');
    expect(apiMock.syncYouTubeChannel).not.toHaveBeenCalled();
  });

  it('loads owned content when a source is selected', () => {
    const source = {
      sourceKey: 'youtube:channel-id:uc-test',
      name: 'test',
      perspective: 'YouTube source',
      contentCount: 2,
      conceptCount: 0,
      status: 'verified' as const,
    };

    component.sources = [source];

    apiMock.listSourceVideos.mockReturnValue(
      of({
        videos: [
          {
            videoId: 'VIDEO-1',
            title: 'Owned video #leadership #focus',
            url: 'https://youtube.com/watch?v=VIDEO-1',
            publishedAt: '2026-08-30T00:00:00Z',
            currentVersionId: 4,
            latestQuizPercentage: 0,
            sourceStatements: [
              {
                text: 'Saved transcript statement.',
                context: 'Transcript language: en',
                startSeconds: 12,
                endSeconds: 18,
              },
            ],
          },
        ],
      }),
    );

    component.selectSource(source);

    expect(apiMock.listSourceVideos).toHaveBeenCalledWith('youtube:channel-id:uc-test');
    expect(component.selectedSource).toBe(source);
    expect(component.sourceVideos).toHaveLength(1);
    expect(component.sourceVideos[0]?.videoId).toBe('VIDEO-1');
    expect(component.sourceVideosLoading).toBe(false);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).not.toContain('Saved transcript statement.');
    expect(fixture.nativeElement.querySelector('.source-video-title').textContent.trim()).toBe(
      'Owned video',
    );
    expect(fixture.nativeElement.querySelectorAll('.video-categories span')).toHaveLength(2);
    expect(fixture.nativeElement.querySelector('.video-thumbnail img').src).toContain(
      '/vi/VIDEO-1/mqdefault.jpg',
    );
    expect(fixture.nativeElement.textContent).toContain('Knowledge');
    const versionAndScore = Array.from(
      fixture.nativeElement.querySelectorAll('.source-video-metadata .metadata-item'),
      (item: Element) => item.textContent.trim(),
    );
    expect(versionAndScore.slice(-2)).toEqual(['Version 4', 'Quiz score 0%']);
    const scoreTones = [
      { percentage: 0, tone: 'danger' },
      { percentage: 49, tone: 'danger' },
      { percentage: 50, tone: 'orange' },
      { percentage: 74, tone: 'orange' },
      { percentage: 75, tone: 'blue' },
      { percentage: 90, tone: 'blue' },
      { percentage: 91, tone: 'success' },
      { percentage: 100, tone: 'success' },
    ];
    const loadedVideo = component.sourceVideos[0]!;
    for (const { percentage, tone } of scoreTones) {
      apiMock.listSourceVideos.mockReturnValue(
        of({ videos: [{ ...loadedVideo, latestQuizPercentage: percentage }] }),
      );
      component.selectSource(source);
      fixture.detectChanges();
      const score = fixture.nativeElement.querySelector('.source-video-metadata strong');
      expect(score.textContent.trim()).toBe(`Quiz score ${percentage}%`);
      expect(score.closest('.lens-badge').classList.contains(`lens-badge-${tone}`)).toBe(true);
    }
    expect(fixture.nativeElement.textContent).not.toContain('My Notes');
    expect(fixture.nativeElement.textContent).not.toContain('Version History');
    component.toggleTranscript('VIDEO-1');
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Transcript');
    expect(fixture.nativeElement.textContent).toContain('Saved transcript statement.');
    expect(fixture.nativeElement.textContent).toContain('0:12–0:18');
    component.toggleTranscript('VIDEO-1');
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).not.toContain('Saved transcript statement.');
  });

  it('fetches latest content for a saved source and refreshes its inventory', () => {
    const source = {
      sourceKey: 'youtube:channel-id:uc-test',
      name: 'test',
      perspective: 'YouTube source',
      contentCount: 1,
      conceptCount: 0,
      status: 'verified' as const,
    };
    const latestVideo = {
      videoId: 'LATEST',
      title: 'Latest video',
      url: 'https://youtube.com/watch?v=LATEST',
      publishedAt: '2026-11-24T00:00:00.000Z',
      discoveredAt: '2026-11-24T01:00:00.000Z',
      status: 'discovered' as const,
      currentVersionId: null,
      processedAt: null,
      claimCount: 0,
      sourceStatements: [],
    };
    const storedVideo = {
      videoId: 'STORED',
      title: 'Stored video',
      url: 'https://youtube.com/watch?v=STORED',
      publishedAt: '2026-11-20T00:00:00.000Z',
      discoveredAt: '2026-11-20T01:00:00.000Z',
      status: 'processed' as const,
      currentVersionId: 1,
      processedAt: '2026-11-20T02:00:00.000Z',
      claimCount: 1,
      sourceStatements: [
        {
          text: 'Stored statement.',
          context: 'Transcript language: en',
          startSeconds: null,
          endSeconds: null,
        },
      ],
    };
    component.selectedSource = source;
    component.sources = [source];
    apiMock.syncSource.mockReturnValue(
      of({
        status: 'completed',
        newVideos: [latestVideo],
      }),
    );
    apiMock.listSourceVideos.mockReturnValue(of({ videos: [latestVideo, storedVideo] }));

    component.fetchLatestContent(source);

    expect(apiMock.syncSource).toHaveBeenCalledWith(source.sourceKey);
    expect(apiMock.listSourceVideos).toHaveBeenCalledWith(source.sourceKey);
    expect(component.sourceVideos).toEqual([latestVideo, storedVideo]);
    expect(source.contentCount).toBe(2);
    expect(component.fetchLatestMessage).toBe('1 new item added. No duplicates were created.');
    expect(component.fetchingLatestSourceKey).toBeNull();
  });

  it('keeps existing content when fetching latest fails', () => {
    const source = {
      sourceKey: 'youtube:channel-id:uc-test',
      name: 'test',
      perspective: 'YouTube source',
      contentCount: 1,
      conceptCount: 0,
      status: 'verified' as const,
    };
    const existingVideos = [
      {
        videoId: 'STORED',
        title: 'Stored video',
        url: 'https://youtube.com/watch?v=STORED',
        publishedAt: null,
        discoveredAt: null,
        status: 'processed' as const,
        currentVersionId: 1,
        processedAt: null,
        claimCount: 1,
        sourceStatements: [
          {
            text: 'Existing statement.',
            context: 'Transcript language: und',
            startSeconds: null,
            endSeconds: null,
          },
        ],
      },
    ];
    component.selectedSource = source;
    component.sourceVideos = existingVideos;
    apiMock.syncSource.mockReturnValue(
      throwError(() => ({
        error: { message: 'YouTube could not be reached.' },
      })),
    );

    component.fetchLatestContent(source);

    expect(component.sourceVideos).toBe(existingVideos);
    expect(component.fetchLatestError).toBe('YouTube could not be reached.');
    expect(component.fetchingLatestSourceKey).toBeNull();
    expect(apiMock.listSourceVideos).not.toHaveBeenCalled();
  });

  it('keeps older weeks in the picker and jumps beyond the first five', () => {
    component.selectedSource = {
      sourceKey: 'youtube:channel-id:test',
      name: 'Test channel',
      perspective: 'YouTube channel',
      contentCount: 7,
      conceptCount: 0,
      status: 'verified',
    };
    component.sourceVideos = Array.from({ length: 7 }, (_, index) => ({
      videoId: `VIDEO-${index}`,
      title: `Video ${index + 1}`,
      url: `https://youtube.com/watch?v=VIDEO-${index}`,
      publishedAt: new Date(Date.UTC(2026, 10, 24 - index * 7, 12)).toISOString(),
      discoveredAt: null,
      status: 'discovered',
      currentVersionId: null,
      processedAt: null,
      claimCount: 0,
      sourceStatements: [],
    }));

    expect(component.videoWeeks).toHaveLength(7);
    expect(component.currentVideoWeek?.videos[0]?.videoId).toBe('VIDEO-0');
    expect(component.firstVideoDate).toBe('2026-10-13T12:00:00.000Z');
    expect(component.latestVideoDate).toBe('2026-11-24T12:00:00.000Z');

    fixture.detectChanges();
    const picker = (fixture.nativeElement as HTMLElement).querySelector<HTMLDetailsElement>(
      '.week-picker',
    )!;
    picker.open = true;
    const options = picker.querySelectorAll<HTMLButtonElement>('.week-options button');
    expect(options).toHaveLength(7);
    expect(options[0].getAttribute('aria-current')).toBe('true');
    options[6].click();
    fixture.detectChanges();

    expect(picker.open).toBe(false);
    expect(component.currentVideoWeek?.videos[0]?.videoId).toBe('VIDEO-6');
    expect(fixture.nativeElement.querySelector('.source-video-title').textContent.trim()).toBe(
      'Video 7',
    );
    expect(apiMock.syncSource).not.toHaveBeenCalled();
  });

  it('loads a missing older week from YouTube and shows it when it arrives', () => {
    const source = {
      sourceKey: 'youtube:channel-id:uc-test',
      name: 'test',
      perspective: 'YouTube source',
      contentCount: 1,
      conceptCount: 0,
      status: 'verified' as const,
    };
    const latest: SourceVideo = {
      videoId: 'LATEST',
      title: 'Latest',
      url: 'https://youtube.com/watch?v=LATEST',
      publishedAt: '2026-11-24T12:00:00.000Z',
      discoveredAt: null,
      status: 'discovered',
      currentVersionId: null,
      processedAt: null,
      claimCount: 0,
      sourceStatements: [],
    };
    const older: SourceVideo = {
      ...latest,
      videoId: 'OLDER',
      title: 'Older',
      url: 'https://youtube.com/watch?v=OLDER',
      publishedAt: '2026-11-10T12:00:00.000Z',
    };
    component.selectedSource = source;
    component.sourceVideos = [latest];
    apiMock.syncSource.mockReturnValue(of({ status: 'completed', newVideos: [] }));
    apiMock.listSourceVideos
      .mockReturnValueOnce(of({ videos: [latest] }))
      .mockReturnValueOnce(of({ videos: [latest, older] }));

    component.showOlderVideoWeek();

    expect(apiMock.syncSource).toHaveBeenCalledTimes(2);
    expect(apiMock.syncSource).toHaveBeenCalledWith(source.sourceKey, true);
    expect(component.currentVideoWeek?.videos.map((video) => video.videoId)).toEqual(['OLDER']);
    expect(component.loadingOlderVideoWeek).toBe(false);
    expect(component.videoWeekError).toBe('');
  });

  it('stops loading an older YouTube week after three failed attempts', () => {
    const source = {
      sourceKey: 'youtube:channel-id:uc-test',
      name: 'test',
      perspective: 'YouTube source',
      contentCount: 1,
      conceptCount: 0,
      status: 'verified' as const,
    };
    component.selectedSource = source;
    component.sourceVideos = [
      {
        videoId: 'LATEST',
        title: 'Latest',
        url: 'https://youtube.com/watch?v=LATEST',
        publishedAt: '2026-11-24T12:00:00.000Z',
        discoveredAt: null,
        status: 'discovered',
        currentVersionId: null,
        processedAt: null,
        claimCount: 0,
        sourceStatements: [],
      },
    ];
    apiMock.syncSource.mockReturnValue(throwError(() => new Error('offline')));

    component.showOlderVideoWeek();

    expect(apiMock.syncSource).toHaveBeenCalledTimes(3);
    expect(component.loadingOlderVideoWeek).toBe(false);
    expect(component.olderVideoWeeksExhausted).toBe(true);
    expect(component.videoWeekError).toContain('after 3 attempts');
  });

  it('keeps loaded weeks navigable after the next YouTube week fails', () => {
    component.selectedSource = {
      sourceKey: 'youtube:channel-id:uc-test',
      name: 'test',
      perspective: 'YouTube source',
      contentCount: 2,
      conceptCount: 0,
      status: 'verified',
    };
    component.sourceVideos = [
      {
        videoId: 'LATEST',
        title: 'Latest week',
        url: 'https://youtube.com/watch?v=LATEST',
        publishedAt: '2026-11-24T12:00:00.000Z',
        discoveredAt: null,
        status: 'discovered',
        currentVersionId: null,
        processedAt: null,
        claimCount: 0,
        sourceStatements: [],
      },
      {
        videoId: 'SECOND',
        title: 'Second week',
        url: 'https://youtube.com/watch?v=SECOND',
        publishedAt: '2026-11-17T12:00:00.000Z',
        discoveredAt: null,
        status: 'discovered',
        currentVersionId: null,
        processedAt: null,
        claimCount: 0,
        sourceStatements: [],
      },
    ];
    apiMock.syncSource.mockReturnValue(throwError(() => new Error('offline')));

    component.showOlderVideoWeek();
    component.showOlderVideoWeek();

    expect(component.olderVideoWeeksExhausted).toBe(true);
    expect(component.currentVideoWeek?.videos[0]?.videoId).toBe('SECOND');
    expect(component.isOlderWeekUnavailable).toBe(true);

    component.showVideoWeek(0);

    expect(component.currentVideoWeek?.videos[0]?.videoId).toBe('LATEST');
    expect(component.isOlderWeekUnavailable).toBe(false);

    component.showOlderVideoWeek();

    expect(component.currentVideoWeek?.videos[0]?.videoId).toBe('SECOND');
    expect(component.videoWeekError).toBe('');
    expect(apiMock.syncSource).toHaveBeenCalledTimes(3);
  });

  it.each([
    { captionsAvailable: true, manualText: '' },
    { captionsAvailable: false, manualText: '' },
    { captionsAvailable: false, manualText: 'My prepared transcript.' },
  ])('opens the transcript editor and handles caption retries (%j)', ({ captionsAvailable, manualText }) => {
    const source = {
      name: 'test',
      perspective: 'YouTube source',
      status: 'verified' as const,
      contentCount: 1,
      conceptCount: 0,
      sourceKey: 'youtube:channel-id:test',
    };

    const video: SourceVideo = {
      videoId: 'VIDEO-123',
      title: 'Test video',
      url: 'https://youtube.com/watch?v=VIDEO-123',
      publishedAt: '2026-08-30T00:00:00.000Z',
      discoveredAt: '2026-08-30T01:00:00.000Z',
      status: 'discovered' as const,
      currentVersionId: null,
      processedAt: null,
      claimCount: 0,
      sourceStatements: [],
    };

    component.sources = [source];
    component.sourceVideos = [video];
    component.selectedSource = source;

    const reviewResult = (available: boolean) => ({
      sourceKey: source.sourceKey,
      videoId: video.videoId,
      status: 'needs-review',
      video: {
        ...video,
        status: 'needs-review',
        transcriptFetchStatus: available ? 'available' : 'failed',
        transcriptLanguage: available ? 'en' : null,
        claimCount: available ? 1 : 0,
        sourceStatements: available ? [
          {
            text: 'Retrieved caption.',
            context: 'YouTube caption',
            startSeconds: 3,
            endSeconds: 8,
          },
        ] : [],
      },
    });
    apiMock.updateSourceVideoStatus.mockReturnValue(of(reviewResult(captionsAvailable)));

    component.updateSourceVideoStatus(video, 'needs-review');

    expect(apiMock.updateSourceVideoStatus).toHaveBeenCalledWith(
      source.sourceKey,
      video.videoId,
      'needs-review',
    );
    expect(video.status).toBe('needs-review');
    expect(video.currentVersionId).toBeNull();
    expect(component.isTranscriptExpanded(video.videoId)).toBe(captionsAvailable);
    expect(component.processingVideoId).toBe(video.videoId);
    expect(component.processingTranscript).toBe(captionsAvailable ? 'Retrieved caption.' : '');
    expect(fixture.nativeElement.querySelector('.transcript-panel').textContent).toContain(
      captionsAvailable ? 'Approve transcript' : 'Paste the transcript to continue or retry later.',
    );
    if (!captionsAvailable) {
      apiMock.updateSourceVideoStatus.mockReturnValue(of(reviewResult(true)));
      component.processingTranscript = manualText;
      const buttons = fixture.nativeElement.querySelectorAll('.transcript-panel button') as NodeListOf<HTMLButtonElement>;
      const retry = Array.from(buttons).find((button) => button.textContent.trim() === 'Retry captions')!;
      retry.click();
      expect(apiMock.updateSourceVideoStatus).toHaveBeenCalledTimes(2);
      expect(video.transcriptFetchStatus).toBe('available');
      expect(component.processingTranscript).toBe(manualText || 'Retrieved caption.');
    }
    expect(apiMock.processSourceVideo).not.toHaveBeenCalled();
    expect(apiMock.listSourceVideos).not.toHaveBeenCalled();
  });

  it('skips a processed video from its menu and restores it to review with its transcript', async () => {
    const source = {
      name: 'Test source',
      perspective: 'YouTube source',
      status: 'verified' as const,
      contentCount: 1,
      conceptCount: 0,
      sourceKey: 'youtube:channel-id:test',
    };
    const video: SourceVideo = {
      videoId: 'VIDEO-SKIP',
      title: 'Recorded video',
      url: 'https://youtube.com/watch?v=VIDEO-SKIP',
      publishedAt: '2026-08-30T00:00:00.000Z',
      discoveredAt: null,
      status: 'processed',
      currentVersionId: 2,
      processedAt: null,
      claimCount: 1,
      sourceStatements: [{ text: 'Saved transcript.', context: '', startSeconds: 3, endSeconds: 8 }],
    };
    apiMock.listSourceVideos.mockReturnValue(of({ videos: [video] }));
    apiMock.updateSourceVideoStatus
      .mockReturnValueOnce(throwError(() => ({ error: { message: 'Try again later.' } })))
      .mockReturnValueOnce(of({ status: 'skipped', video: { ...video, status: 'skipped' } }))
      .mockReturnValueOnce(of({ status: 'needs-review', video: { ...video, status: 'needs-review' } }));
    component.selectSource(source);
    fixture.detectChanges();
    const ui = fixture.nativeElement as HTMLElement;
    const selectAction = (text: string) => {
      const menu = ui.querySelector<HTMLDetailsElement>('.video-menu')!;
      menu.open = true;
      const actions = Array.from(menu.querySelectorAll<HTMLButtonElement>('button'));
      actions.find((action) => action.textContent.trim() === text)!.click();
      fixture.detectChanges();
    };

    selectAction('Skip video');
    expect(ui.querySelector('.source-video [role="alert"]')?.textContent).toContain('Try again later.');
    expect(video.status).toBe('processed');

    selectAction('Skip video');
    expect(apiMock.updateSourceVideoStatus).toHaveBeenLastCalledWith(source.sourceKey, video.videoId, 'skipped');
    expect(ui.querySelector('.source-video')).toBeNull();
    expect(ui.querySelector('.video-week-heading')?.textContent).toContain('Show skipped (1)');
    expect(ui.textContent).toContain('All videos this week are skipped.');

    ui.querySelector<HTMLInputElement>('.show-skipped input')!.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(ui.querySelector('.source-video app-lens-badge')?.textContent).toContain('Skipped');
    expect(ui.querySelector('.video-knowledge')).toBeNull();

    selectAction('Move to review');
    expect(apiMock.updateSourceVideoStatus).toHaveBeenLastCalledWith(source.sourceKey, video.videoId, 'needs-review');
    expect(ui.querySelector('.source-video app-lens-badge')?.textContent).toContain('Needs review');
    expect(ui.querySelector('.source-statement p')?.textContent).toBe('Saved transcript.');
    expect(video.currentVersionId).toBe(2);
  });

  it('summarizes the current transcript in its accordion and preserves pasted formatting', () => {
    const source = {
      name: 'test',
      perspective: 'YouTube source',
      status: 'verified' as const,
      contentCount: 1,
      conceptCount: 0,
      sourceKey: 'youtube:channel-id:test',
    };
    const video: SourceVideo = {
      videoId: 'VIDEO-123',
      title: 'Test video',
      url: 'https://youtube.com/watch?v=VIDEO-123',
      publishedAt: null,
      discoveredAt: null,
      status: 'needs-review' as const,
      currentVersionId: null,
      processedAt: null,
      claimCount: 0,
      sourceStatements: [],
    };
    component.selectedSource = source;
    component.sourceVideos = [video];
    fixture.detectChanges();
    const ui = fixture.nativeElement as HTMLElement;
    expect(ui.querySelector('.video-menu-panel a')).toBeNull();
    component.openVideoProcessing(video);
    const paste = '\n  Plants convert sunlight into energy.\n\n\tLeaves absorb sunlight.  \n';
    component.processingTranscript = paste;
    apiMock.processSourceVideo.mockReturnValue(
      of({
        sourceKey: source.sourceKey,
        videoId: video.videoId,
        status: 'processed',
        attemptId: 1,
        versionId: 1,
        claimCount: 1,
        latestQuizPercentage: 67,
      }),
    );

    component.processSourceVideo(video);

    expect(apiMock.processSourceVideo).toHaveBeenCalledWith(source.sourceKey, video.videoId, paste);
    expect(video.status).toBe('processed');
    expect(ui.querySelector('.source-video-metadata')?.textContent).toContain('Quiz score 67%');
    const quizLink = ui.querySelector<HTMLAnchorElement>('.video-menu-panel a')!;
    expect(quizLink.textContent.trim()).toBe('Take quiz');
    const quizUrl = new URL(quizLink.href);
    expect(quizUrl.pathname).toBe('/quiz');
    expect(quizUrl.searchParams.get('source')).toBe(source.sourceKey);
    expect(quizUrl.searchParams.get('topic')).toBe(video.videoId);
    expect(video.sourceStatements.map((statement) => statement.text)).toEqual([paste]);
    expect(component.processingToast).toEqual({
      videoId: video.videoId,
      message: 'Transcript saved · 1 source statement · Version 1',
    });
    expect(component.processingVideoId).toBeNull();
    component.toggleTranscript(video.videoId);
    expect(fixture.nativeElement.querySelector('.source-statement p').textContent).toBe(paste);
    const summary = fixture.nativeElement.querySelector('.transcript-summary');
    expect(summary.querySelectorAll('li')).toHaveLength(1);
    expect(summary.textContent).toContain('Plants convert sunlight into energy.');
    expect(summary.textContent).not.toContain('Leaves absorb sunlight.');
    component.openVideoProcessing(video);
    expect(component.processingTranscript).toBe(paste);

    const edited = 'Roots absorb water from the soil.';
    component.processingTranscript = edited;
    apiMock.processSourceVideo.mockReturnValueOnce(of({ status: 'processed', versionId: 2, claimCount: 1 }));
    component.processSourceVideo(video);
    expect(ui.querySelector('.source-video-metadata')?.textContent).not.toContain('Quiz score');
    expect(fixture.nativeElement.querySelector('.transcript-summary').textContent).toContain(edited);
    expect(fixture.nativeElement.querySelector('.source-statement p').textContent).toBe(edited);
  });

  it('preloads an automatic transcript for review and preserves its timestamps on approval', () => {
    const source = {
      name: 'test',
      perspective: 'YouTube source',
      status: 'verified' as const,
      contentCount: 1,
      conceptCount: 0,
      sourceKey: 'youtube:channel-id:test',
    };
    const statements = [
      {
        text: 'Automatic transcript statement.',
        context: 'Automatic YouTube transcript (en) · Review required',
        startSeconds: 4,
        endSeconds: 9,
      },
    ];
    const video: SourceVideo = {
      videoId: 'AUTO-TRANSCRIPT',
      title: 'Transcript video',
      url: 'https://youtube.com/watch?v=AUTO-TRANSCRIPT',
      publishedAt: null,
      discoveredAt: null,
      status: 'needs-review',
      currentVersionId: null,
      processedAt: null,
      claimCount: 1,
      sourceStatements: statements,
      transcriptFetchStatus: 'available',
      transcriptLanguage: 'en',
      transcriptProvider: 'youtube-public-captions',
      transcriptFetchedAt: '2026-11-24T00:00:00.000Z',
    };
    component.selectedSource = source;
    component.sourceVideos = [video];
    apiMock.processSourceVideo.mockReturnValue(
      of({
        sourceKey: source.sourceKey,
        videoId: video.videoId,
        status: 'processed',
        attemptId: 1,
        versionId: 2,
        claimCount: 1,
      }),
    );

    component.openVideoProcessing(video);

    expect(component.processingTranscript).toBe('Automatic transcript statement.');
    expect(video.status).toBe('needs-review');

    component.processSourceVideo(video);

    expect(apiMock.processSourceVideo).toHaveBeenCalledWith(
      source.sourceKey,
      video.videoId,
      'Automatic transcript statement.',
      statements,
      'en',
    );
    expect(video.sourceStatements[0]?.startSeconds).toBe(4);
    expect(video.status).toBe('processed');
  });

  it('modifies from the saved text and deletes a confirmed transcript', () => {
    const source = {
      name: 'test',
      perspective: 'YouTube source',
      status: 'verified' as const,
      contentCount: 1,
      conceptCount: 0,
      sourceKey: 'youtube:channel-id:test',
    };
    const video: SourceVideo = {
      videoId: 'VIDEO-123',
      title: 'Test video',
      url: 'https://youtube.com/watch?v=VIDEO-123',
      publishedAt: null,
      discoveredAt: null,
      status: 'processed',
      currentVersionId: 4,
      processedAt: '2026-11-24T00:00:00.000Z',
      claimCount: 2,
      sourceStatements: [
        { text: 'First saved statement.', context: '', startSeconds: null, endSeconds: null },
        { text: 'Second saved statement.', context: '', startSeconds: null, endSeconds: null },
      ],
    };
    component.selectedSource = source;
    component.sourceVideos = [video];
    component.processingToast = { videoId: video.videoId, message: 'Saved.' };
    component.expandedTranscriptVideoIds.add(video.videoId);

    component.openVideoProcessing(video);

    expect(component.processingTranscript).toBe(
      'First saved statement.\n\nSecond saved statement.',
    );

    component.openDeleteTranscriptConfirmation(video);
    apiMock.deleteSourceVideoTranscript.mockReturnValue(
      of({
        status: 'deleted',
        sourceKey: source.sourceKey,
        videoId: video.videoId,
        deletedProcessingAttempts: 2,
        deletedContentVersions: 1,
      }),
    );

    component.confirmDeleteTranscript();

    expect(apiMock.deleteSourceVideoTranscript).toHaveBeenCalledWith(
      source.sourceKey,
      video.videoId,
    );
    expect(video.status).toBe('needs-review');
    expect(video.currentVersionId).toBeNull();
    expect(video.sourceStatements).toEqual([]);
    expect(component.processingToast).toBeNull();
    expect(component.expandedTranscriptVideoIds.has(video.videoId)).toBe(false);
    expect(component.videoPendingTranscriptDeletion).toBeNull();
    expect(component.processingVideoId).toBeNull();
  });

  it('opens and cancels source deletion without deleting data', () => {
    const source = {
      name: 'test',
      perspective: 'YouTube source',
      status: 'verified' as const,
      contentCount: 1,
      conceptCount: 0,
      sourceKey: 'youtube:channel-id:test',
    };

    component.openDeleteSourceConfirmation(source);

    expect(component.showDeleteSource).toBe(true);
    expect(component.sourcePendingDeletion).toBe(source);

    component.cancelDeleteSource();

    expect(component.showDeleteSource).toBe(false);
    expect(component.sourcePendingDeletion).toBeNull();
    expect(apiMock.deleteSource).not.toHaveBeenCalled();
  });

  it('deletes the confirmed source and clears all selected-source state', () => {
    const source = {
      name: 'test',
      perspective: 'YouTube source',
      status: 'verified' as const,
      contentCount: 1,
      conceptCount: 0,
      sourceKey: 'youtube:channel-id:test',
    };
    const retainedSource = {
      name: 'keep',
      perspective: 'YouTube source',
      status: 'verified' as const,
      contentCount: 0,
      conceptCount: 0,
      sourceKey: 'youtube:channel-id:keep',
    };
    component.sources = [source, retainedSource];
    component.selectedSource = source;
    component.sourceVideos = [
      {
        videoId: 'VIDEO-123',
        title: 'Test video',
        url: 'https://youtube.com/watch?v=VIDEO-123',
        publishedAt: null,
        discoveredAt: null,
        status: 'processed',
        currentVersionId: 1,
        processedAt: '2026-11-24T00:00:00.000Z',
        claimCount: 1,
        sourceStatements: [
          {
            text: 'Saved statement.',
            context: 'Transcript language: und',
            startSeconds: null,
            endSeconds: null,
          },
        ],
      },
    ];
    component.processingToast = { videoId: 'VIDEO-123', message: 'Saved.' };
    component.openDeleteSourceConfirmation(source);
    apiMock.deleteSource.mockReturnValue(
      of({
        status: 'deleted',
        sourceKey: source.sourceKey,
        deletedVideos: 1,
        deletedProcessingAttempts: 1,
        deletedContentVersions: 1,
      }),
    );

    component.confirmDeleteSource();

    expect(apiMock.deleteSource).toHaveBeenCalledWith(source.sourceKey);
    expect(component.sources).toEqual([retainedSource]);
    expect(component.selectedSource).toBeNull();
    expect(component.sourceVideos).toEqual([]);
    expect(component.processingToast).toBeNull();
    expect(component.showDeleteSource).toBe(false);
    expect(component.sourcePendingDeletion).toBeNull();
  });

  it('keeps the source and confirmation open when deletion fails', () => {
    const source = {
      name: 'test',
      perspective: 'YouTube source',
      status: 'verified' as const,
      contentCount: 1,
      conceptCount: 0,
      sourceKey: 'youtube:channel-id:test',
    };
    component.sources = [source];
    component.selectedSource = source;
    component.openDeleteSourceConfirmation(source);
    apiMock.deleteSource.mockReturnValue(
      throwError(() => ({
        error: { message: 'Source deletion failed.' },
      })),
    );

    component.confirmDeleteSource();

    expect(component.sources).toEqual([source]);
    expect(component.selectedSource).toBe(source);
    expect(component.showDeleteSource).toBe(true);
    expect(component.deleteSourceError).toBe('Source deletion failed.');
    expect(component.deletingSource).toBe(false);
  });
});

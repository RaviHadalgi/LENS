import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';

export type SourceType = 'channel' | 'playlist' | 'video';
export type SourceBackfill = 'recent' | 'all';

export interface SourceProfile {
  name: string;
  selfDescription: string;
  education: string;
  professionalExperience: string;
  relevantExpertise: string;
  perspective: string;
  evidenceStyle: string;
  userPerspective: string;
  userRelevantFor: string;
  userNotes: string;
}

export type ConversationMode = 'all' | 'related' | 'deep';

export interface ConversationAnswer {
  summary: string;
  sources: Array<{
    creator: string;
    perspective: string;
    context: string;
    statement: string;
    timestamp: string;
  }>;
  commonGround: string;
  differences: string;
  stats: {
    sources: number;
    knowledgeItems: number;
    repeatedFiltered: number;
    newConnections: number;
  };
}

export interface ConversationTurn {
  id: number;
  question: string;
  mode: ConversationMode;
  answer: ConversationAnswer | CategoryConversationAnswer | LocalKnowledgeAnswer;
  createdAt: string;
}

export interface CategoryConversationAnswer {
  categories: Array<Pick<SourceCategory, 'id' | 'name'>>;
  comparison: CompareAnswer;
}

export interface LocalKnowledgeAnswer extends CategoryConversationAnswer {
  kind: 'local-knowledge-v1';
  outcome: 'matches' | 'related' | 'no-match' | 'no-transcripts' | 'needs-context' | 'evidence-changed';
  indexing: boolean;
  contextTurnId?: number;
  synthesis?: {
    status: 'generated';
    model: string;
    blocks: Array<{ text: string; passageIds: string[] }>;
    missing: string;
  } | { status: 'insufficient' } | { status: 'unavailable'; reason?: 'timeout' };
}

export type SaveConversationTurn = {
  conversationId: string | null;
  question: string;
  mode: ConversationMode;
  categoryIds: number[];
};

export interface AskModelStatus {
  connection: 'connected' | 'offline' | 'not-responding' | 'cloud-enabled' | 'unverified';
  selectedModel: string | null;
  modelStatus: 'off' | 'unchecked' | 'missing' | 'incompatible' | 'ready';
  models: string[];
}

export interface ConversationSummary {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  turnCount: number;
}

export interface AskSuggestion {
  title: string;
  description: string;
}

export interface LensConversation extends ConversationSummary {
  turns: ConversationTurn[];
}

export interface AnalyzeSourceResponse {
  platform: 'youtube' | 'unknown';
  type: SourceType | 'unknown';
  url: string;
  externalId: string | null;
  status: 'detected' | 'unsupported' | 'invalid';
  metadataStatus: 'available' | 'unavailable' | 'not-requested';
  metadata: {
    title: string;
    authorName: string;
    authorUrl: string;
    thumbnailUrl: string | null;
    providerName: string;
    description?: string | null;
    publishedAt?: string | null;
    duration?: string | null;
    captionsAvailable?: boolean | null;
    viewCount?: number | null;
    itemCount?: number | null;
  } | null;
  metadataMessage: string | null;
  channel: {
    platform: 'youtube';
    channelId: string;
    handle: string | null;
    name: string;
    description: string | null;
    thumbnailUrl: string | null;
    subscriberCount: number | null;
    hiddenSubscriberCount: boolean | null;
    videoCount: number | null;
    viewCount: number | null;
    country: string | null;
    createdAt: string | null;
    uploadsPlaylistId: string | null;
    sourceUrl: string;
    provider: string;
    fetchedAt: string;
  } | null;
  creatorIdentity: {
    displayName: string;
    profileUrl: string | null;
    status: 'needs-review';
    basis: string;
  } | null;
}

export interface YouTubeSyncResponse {
  platform: 'youtube';
  type: SourceType;
  sourceKey?: string;
  url: string;
  channelId: string | null;
  handle: string | null;
  feedUrl: string | null;
  status: 'completed' | 'needs-review' | 'failed';
  sync: {
    sourceId: string;
    channelId: string;
    channelUrl: string;
    handle: string | null;
    lastCheckedAt: string | null;
    lastSuccessfulSyncAt: string | null;
  } | null;
  discovered: Array<{
    videoId: string;
    title: string | null;
    url: string;
    publishedAt: string | null;
    discoveredAt?: string;
    status?: string;
  }>;
  skipped: Array<{
    videoId: string;
    title: string | null;
    url: string;
    publishedAt: string | null;
    status?: string;
  }>;
  newVideos: Array<{
    videoId: string;
    title: string | null;
    url: string;
    publishedAt: string | null;
    discoveredAt?: string;
    status?: string;
  }>;
  historyExhausted?: boolean;
  message: string | null;
}
export interface SourceAccount {
  sourceKey: string;
  platform: 'youtube';
  sourceType: SourceType;
  displayName?: string | null;
  profile?: SourceProfile | null;
  externalId: string;
  url: string;
  handle: string | null;
  status: 'active' | 'needs-review' | 'failed';
  lastCheckedAt: string | null;
  lastSuccessfulSyncAt: string | null;
  createdAt: string;
  updatedAt: string;
  contentCount: number;
}

export interface SourceCategory {
  id: number;
  name: string;
  sourceKeys: string[];
}

export interface SourceVideo {
  videoId: string;
  title: string | null;
  url: string;
  publishedAt: string | null;
  discoveredAt: string | null;
  status: 'discovered' | 'skipped' | 'processed' | 'failed' | 'needs-review' | 'processing' | null;
  currentVersionId: number | null;
  latestQuizPercentage?: number | null;
  processedAt: string | null;
  claimCount: number;
  sourceStatements: SourceStatement[];
  transcriptFetchStatus?: 'available' | 'unavailable' | 'failed' | 'removed' | null;
  transcriptLanguage?: string | null;
  transcriptProvider?: string | null;
  transcriptFetchedAt?: string | null;
}

export interface SourceStatement {
  text: string;
  context: string;
  startSeconds: number | null;
  endSeconds: number | null;
}

export interface ComparePassage extends Pick<SourceStatement, 'text' | 'startSeconds' | 'endSeconds'> {
  id: string;
  title: string | null;
  url: string;
  versionId: number;
  sourceKeys: string[];
}

export interface CompareAnswer {
  question: string;
  highlights: ComparePassage[];
  sources: Array<{
    sourceKey: string;
    name: string;
    hasApprovedTranscript: boolean;
    passages: ComparePassage[];
  }>;
}

export type ReviewVideoStatus = 'needs-review' | 'skipped';

export interface ReviewQueueVideo extends Pick<
  SourceVideo,
  'videoId' | 'title' | 'url' | 'publishedAt' | 'currentVersionId' | 'transcriptFetchStatus'
> {
  status: ReviewVideoStatus;
  sourceKeys: string[];
}

export interface ReviewQueue {
  sources: Array<{ sourceKey: string; name: string }>;
  videos: ReviewQueueVideo[];
}

export type QuizTopic = Pick<SourceVideo, 'videoId' | 'title' | 'publishedAt'>;

export interface SourceQuiz {
  sourceKey: string;
  topic: QuizTopic;
  url: string;
  versionId: number;
  questions: Array<{
    prompt: string;
    options: string[];
    correctAnswer: string;
    evidence: Pick<SourceStatement, 'text' | 'startSeconds' | 'endSeconds'>;
  }>;
}

export interface QuizAttempt extends Omit<SourceQuiz, 'questions'> {
  attemptId: string;
  questions: Array<Pick<SourceQuiz['questions'][number], 'prompt' | 'options'>>;
}

export interface QuizResult {
  attemptId: string;
  correctCount: number;
  questionCount: number;
  completedAt: string;
  selectedOptions: number[];
  questions: SourceQuiz['questions'];
}

export interface QuizAnalysisTopic {
  sourceKey: string;
  sourceName: string;
  videoId: string;
  title: string | null;
  url: string;
  versionId: number;
  latestPercentage: number;
  completedAt: string;
  attemptCount: number;
  canRetake: boolean;
}

export interface QuizAnalysisAttempt extends Pick<
  QuizResult, 'attemptId' | 'completedAt' | 'correctCount' | 'questionCount'
> {
  versionId: number;
  percentage: number;
}

export interface QuizAnalysis {
  topic: QuizAnalysisTopic;
  attempts: QuizAnalysisAttempt[];
  missedQuestions: Array<Pick<
    SourceQuiz['questions'][number], 'prompt' | 'correctAnswer' | 'evidence'
  > & { selectedAnswer: string }>;
}

export interface LifeDimensionInput {
  name: string;
  color: string;
}

export interface LifeDimension extends LifeDimensionInput {
  id: number;
  description: string;
  createdAt: string;
  updatedAt: string;
}

export interface LifeCheckInInput {
  answers: string[];
  ratings: Array<{ dimensionId: number; current: number; desired: number }>;
  sourceKeys: string[];
}

export interface LifeCheckIn extends Omit<LifeCheckInInput, 'ratings'> {
  id: number;
  createdAt: string;
  ratings: Array<LifeCheckInInput['ratings'][number] & { name: string }>;
}

export interface LifeActivity {
  dimensionId: number;
  dimensionName: string;
  action: string;
  frequency: string | null;
  evidence: {
    title: string; sourceName: string; url: string; excerpt: string; versionId: number | null; startSeconds: number | null;
  } | null;
}

export interface LifeGoalInput {
  title: string;
  type: string;
  frequency: string;
  description: string;
}

export interface LifeGoal extends LifeGoalInput {
  id: number;
  dimensionId: number;
  createdAt: string;
  updatedAt: string;
}

export interface TrackerCounts {
  sessions: number;
  discovered: number;
  reviewed: number;
  quizzes: number;
}

export interface TrackerDay extends TrackerCounts {
  date: string;
}

export interface TrackerOverview {
  totals: TrackerCounts;
  days: TrackerDay[];
  priorBrowserVisits: number;
  library: {
    sources: number;
    discovered: number;
    needsReview: number;
    processed: number;
    skipped: number;
    processing: number;
    failed: number;
  };
}

export interface ListSourceVideosResponse {
  sourceKey: string;
  videos: SourceVideo[];
}

export interface ListSourcesResponse {
  sources: SourceAccount[];
}

export interface DeleteSourceResponse {
  status: 'deleted';
  sourceKey: string;
  deletedVideos: number;
  deletedProcessingAttempts: number;
  deletedContentVersions: number;
}

export interface DeleteVideoTranscriptResponse {
  status: 'deleted';
  sourceKey: string;
  videoId: string;
  deletedProcessingAttempts: number;
  deletedContentVersions: number;
}

export interface ProcessVideoResponse {
  sourceKey: string;
  videoId: string;
  status: 'processed' | 'unchanged';
  attemptId: number;
  versionId: number;
  claimCount: number;
  latestQuizPercentage?: number | null;
}

@Injectable({
  providedIn: 'root',
})
export class LensApiService {
  private readonly http = inject(HttpClient);

  private readonly baseUrl = '/api';

  listConversations(): Observable<{ conversations: ConversationSummary[] }> {
    return this.http.get<{ conversations: ConversationSummary[] }>(`${this.baseUrl}/conversations`);
  }

  getAskModel(): Observable<AskModelStatus> {
    return this.http.get<AskModelStatus>(`${this.baseUrl}/conversations/model`);
  }

  setAskModel(model: string | null): Observable<AskModelStatus> {
    return this.http.put<AskModelStatus>(`${this.baseUrl}/conversations/model`, { model });
  }

  getConversation(conversationId: string): Observable<{ conversation: LensConversation }> {
    return this.http.get<{ conversation: LensConversation }>(
      `${this.baseUrl}/conversations/${encodeURIComponent(conversationId)}`,
    );
  }

  deleteConversation(conversationId: string): Observable<void> {
    return this.http.delete<void>(
      `${this.baseUrl}/conversations/${encodeURIComponent(conversationId)}`,
    );
  }

  saveConversationTurn(input: SaveConversationTurn): Observable<{ conversation: LensConversation; created: boolean }> {
    return this.http.post<{ conversation: LensConversation; created: boolean }>(
      `${this.baseUrl}/conversations/turns`,
      input,
    );
  }

  analyzeSource(url: string): Observable<AnalyzeSourceResponse> {
    return this.http.post<AnalyzeSourceResponse>(`${this.baseUrl}/sources/analyze`, { url });
  }

  syncYouTubeChannel(
    url: string,
    options?: { backfill?: SourceBackfill; profile?: SourceProfile },
  ): Observable<YouTubeSyncResponse> {
    return this.http.post<YouTubeSyncResponse>(`${this.baseUrl}/sources/youtube/sync`, {
      url,
      ...options,
    });
  }

  getSource(sourceKey: string): Observable<{ source: SourceAccount }> {
    return this.http.get<{ source: SourceAccount }>(
      `${this.baseUrl}/sources/${encodeURIComponent(sourceKey)}`,
    );
  }

  updateSourceProfile(
    sourceKey: string,
    profile: SourceProfile,
  ): Observable<{ sourceKey: string; profile: SourceProfile }> {
    return this.http.patch<{ sourceKey: string; profile: SourceProfile }>(
      `${this.baseUrl}/sources/${encodeURIComponent(sourceKey)}`,
      { profile },
    );
  }

  syncSource(sourceKey: string, older = false): Observable<YouTubeSyncResponse> {
    return this.http.post<YouTubeSyncResponse>(
      `${this.baseUrl}/sources/${encodeURIComponent(sourceKey)}/sync`,
      older ? { older: true } : {},
    );
  }

  listSources(): Observable<ListSourcesResponse> {
    return this.http.get<ListSourcesResponse>(`${this.baseUrl}/sources`);
  }

  listSourceCategories() {
    return this.http.get<{ categories: SourceCategory[] }>(`${this.baseUrl}/source-categories`);
  }

  createSourceCategory(name: string) {
    return this.http.post<{ categories: SourceCategory[] }>(`${this.baseUrl}/source-categories`, { name });
  }

  renameSourceCategory(id: number, name: string) {
    return this.http.patch<{ categories: SourceCategory[] }>(`${this.baseUrl}/source-categories/${id}`, { name });
  }

  deleteSourceCategory(id: number) {
    return this.http.delete<{ categories: SourceCategory[] }>(`${this.baseUrl}/source-categories/${id}`);
  }

  setSourceCategories(sourceKey: string, categoryIds: number[]) {
    return this.http.put<{ categories: SourceCategory[] }>(`${this.baseUrl}/source-categories/memberships`, { sourceKey, categoryIds });
  }

  compareSources(question: string, sourceKeys: string[]): Observable<CompareAnswer> {
    return this.http.post<CompareAnswer>(`${this.baseUrl}/compare`, { question, sourceKeys });
  }

  listAskSuggestions(): Observable<{ suggestions: AskSuggestion[] }> {
    return this.http.get<{ suggestions: AskSuggestion[] }>(`${this.baseUrl}/sources/ask-suggestions`);
  }

  deleteSource(sourceKey: string): Observable<DeleteSourceResponse> {
    return this.http.delete<DeleteSourceResponse>(
      `${this.baseUrl}/sources/${encodeURIComponent(sourceKey)}`,
    );
  }

  listSourceVideos(sourceKey: string): Observable<ListSourceVideosResponse> {
    return this.http.get<ListSourceVideosResponse>(
      `${this.baseUrl}/sources/${encodeURIComponent(sourceKey)}/videos`,
    );
  }

  listReviewQueue(): Observable<ReviewQueue> {
    return this.http.get<ReviewQueue>(`${this.baseUrl}/sources/review-queue`);
  }

  getSourceVideo(sourceKey: string, videoId: string): Observable<{ video: SourceVideo }> {
    return this.http.get<{ video: SourceVideo }>(
      `${this.baseUrl}/sources/${encodeURIComponent(sourceKey)}/videos/${encodeURIComponent(videoId)}`,
    );
  }

  listQuizTopics(sourceKey: string): Observable<{ topics: QuizTopic[] }> {
    return this.http.get<{ topics: QuizTopic[] }>(
      `${this.baseUrl}/sources/${encodeURIComponent(sourceKey)}/quiz-topics`,
    );
  }

  startQuizAttempt(sourceKey: string, videoId: string): Observable<QuizAttempt> {
    return this.http.post<QuizAttempt>(
      `${this.baseUrl}/sources/${encodeURIComponent(sourceKey)}/videos/${encodeURIComponent(videoId)}/quiz-attempts`,
      {},
    );
  }

  completeQuizAttempt(attempt: QuizAttempt, selectedOptions: number[]): Observable<QuizResult> {
    return this.http.put<QuizResult>(
      `${this.baseUrl}/sources/${encodeURIComponent(attempt.sourceKey)}/videos/${encodeURIComponent(attempt.topic.videoId)}/quiz-attempts/${encodeURIComponent(attempt.attemptId)}`,
      { selectedOptions },
    );
  }

  listQuizAnalyses(): Observable<{ topics: QuizAnalysisTopic[] }> {
    return this.http.get<{ topics: QuizAnalysisTopic[] }>(`${this.baseUrl}/life/topics`);
  }

  getQuizAnalysis(sourceKey: string, videoId: string): Observable<QuizAnalysis> {
    return this.http.get<QuizAnalysis>(
      `${this.baseUrl}/life/topics/${encodeURIComponent(sourceKey)}/${encodeURIComponent(videoId)}`,
    );
  }

  listLifeDimensions(): Observable<{ dimensions: LifeDimension[] }> {
    return this.http.get<{ dimensions: LifeDimension[] }>(`${this.baseUrl}/life/dimensions`);
  }

  listLifeCheckIns(): Observable<{ checkIns: LifeCheckIn[] }> {
    return this.http.get<{ checkIns: LifeCheckIn[] }>(`${this.baseUrl}/life/check-ins`);
  }

  saveLifeCheckIn(input: LifeCheckInInput, requestId: string): Observable<{ checkIn: LifeCheckIn }> {
    return this.http.post<{ checkIn: LifeCheckIn }>(`${this.baseUrl}/life/check-ins`, { ...input, requestId });
  }

  getLifeActivities(checkInId: number): Observable<{ activities: LifeActivity[] }> {
    return this.http.get<{ activities: LifeActivity[] }>(`${this.baseUrl}/life/check-ins/${checkInId}/activities`);
  }

  reorderLifeDimensions(ids: number[]): Observable<{ dimensions: LifeDimension[] }> {
    return this.http.put<{ dimensions: LifeDimension[] }>(`${this.baseUrl}/life/dimensions/order`, { ids });
  }

  createLifeDimension(
    dimension: LifeDimensionInput,
    requestId: string,
  ): Observable<{ dimension: LifeDimension }> {
    return this.http.post<{ dimension: LifeDimension }>(`${this.baseUrl}/life/dimensions`, {
      ...dimension,
      requestId,
    });
  }

  updateLifeDimension(
    id: number,
    dimension: LifeDimensionInput & { description?: string },
  ): Observable<{ dimension: LifeDimension }> {
    return this.http.put<{ dimension: LifeDimension }>(`${this.baseUrl}/life/dimensions/${id}`, dimension);
  }

  deleteLifeDimension(id: number): Observable<void> {
    return this.http.delete<void>(`${this.baseUrl}/life/dimensions/${id}`);
  }

  listLifeGoals(dimensionId: number): Observable<{ goals: LifeGoal[] }> {
    return this.http.get<{ goals: LifeGoal[] }>(`${this.baseUrl}/life/dimensions/${dimensionId}/goals`);
  }

  createLifeGoal(dimensionId: number, goal: LifeGoalInput, requestId: string): Observable<{ goal: LifeGoal }> {
    return this.http.post<{ goal: LifeGoal }>(`${this.baseUrl}/life/dimensions/${dimensionId}/goals`, {
      ...goal,
      requestId,
    });
  }

  updateLifeGoal(dimensionId: number, goalId: number, goal: LifeGoalInput): Observable<{ goal: LifeGoal }> {
    return this.http.put<{ goal: LifeGoal }>(
      `${this.baseUrl}/life/dimensions/${dimensionId}/goals/${goalId}`, goal,
    );
  }

  deleteLifeGoal(dimensionId: number, goalId: number): Observable<void> {
    return this.http.delete<void>(`${this.baseUrl}/life/dimensions/${dimensionId}/goals/${goalId}`);
  }

  reorderLifeGoals(dimensionId: number, ids: number[]): Observable<{ goals: LifeGoal[] }> {
    return this.http.put<{ goals: LifeGoal[] }>(`${this.baseUrl}/life/dimensions/${dimensionId}/goals/order`, { ids });
  }

  getTrackerOverview(): Observable<TrackerOverview> {
    return this.http.get<TrackerOverview>(`${this.baseUrl}/tracker`);
  }

  deleteSourceVideoTranscript(
    sourceKey: string,
    videoId: string,
  ): Observable<DeleteVideoTranscriptResponse> {
    return this.http.delete<DeleteVideoTranscriptResponse>(
      `${this.baseUrl}/sources/${encodeURIComponent(sourceKey)}/videos/${encodeURIComponent(videoId)}/transcript`,
    );
  }

  updateSourceVideoStatus(sourceKey: string, videoId: string, status: 'needs-review' | 'skipped') {
    return this.http.patch<{
      sourceKey: string;
      videoId: string;
      status: NonNullable<SourceVideo['status']>;
      video?: SourceVideo;
    }>(
      `${this.baseUrl}/sources/${encodeURIComponent(sourceKey)}/videos/${encodeURIComponent(videoId)}/status`,
      {
        status,
      },
    );
  }

  processSourceVideo(
    sourceKey: string,
    videoId: string,
    transcriptText: string,
    preservedSegments?: SourceStatement[],
    language = 'und',
  ): Observable<ProcessVideoResponse> {
    const segments = preservedSegments?.length
      ? preservedSegments.map(({ text, startSeconds, endSeconds }) => ({
          text,
          startSeconds,
          endSeconds,
        }))
      : [{ text: transcriptText, startSeconds: null, endSeconds: null }];

    return this.http.post<ProcessVideoResponse>(
      `${this.baseUrl}/sources/${encodeURIComponent(sourceKey)}/videos/${encodeURIComponent(videoId)}/process`,
      { transcript: { language, segments } },
    );
  }
}

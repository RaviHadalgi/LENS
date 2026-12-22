export type SourceType = "channel" | "playlist" | "video";
export type SourceBackfill = "recent" | "all";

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

export type SourceMetadataStatus =
  "available" | "unavailable" | "not-requested";

export interface SourceMetadata {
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
}

export interface ChannelMetadata {
  platform: "youtube";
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
}

export interface CreatorIdentityDraft {
  displayName: string;
  profileUrl: string | null;
  status: "needs-review";
  basis: string;
}

export interface YouTubeRecentVideo {
  videoId: string;
  title: string | null;
  url: string;
  publishedAt: string | null;
  discoveredAt?: string;
  status?:
    | "discovered"
    | "skipped"
    | "processed"
    | "failed"
    | "needs-review"
    | "processing";
}

export interface YouTubeSyncState {
  sourceId: string;
  channelId: string;
  channelUrl: string;
  handle: string | null;
  lastCheckedAt: string | null;
  lastSuccessfulSyncAt: string | null;
}

export interface AnalyzeSourceRequest {
  url: string;
}

export interface AnalyzeSourceResponse {
  platform: "youtube" | "unknown";
  type: SourceType | "unknown";
  url: string;
  externalId: string | null;
  status: "detected" | "unsupported" | "invalid";
  metadataStatus: SourceMetadataStatus;
  metadata: SourceMetadata | null;
  metadataMessage: string | null;
  channel: ChannelMetadata | null;
  creatorIdentity: CreatorIdentityDraft | null;
}

export interface YouTubeSyncResponse {
  platform: "youtube";
  type: SourceType;
  sourceKey?: string;
  url: string;
  channelId: string | null;
  handle: string | null;
  feedUrl: string | null;
  status: "completed" | "needs-review" | "failed";
  sync: YouTubeSyncState | null;
  discovered: YouTubeRecentVideo[];
  skipped: YouTubeRecentVideo[];
  newVideos: YouTubeRecentVideo[];
  historyExhausted?: boolean;
  message: string | null;
}
export interface AnalyzeSourceResponse {
  platform: "youtube" | "unknown";
  type: SourceType | "unknown";
  url: string;
  externalId: string | null;
  status: "detected" | "unsupported" | "invalid";
  metadataStatus: SourceMetadataStatus;
  metadata: SourceMetadata | null;
  metadataMessage: string | null;
  channel: ChannelMetadata | null;
  creatorIdentity: CreatorIdentityDraft | null;
  sync?: YouTubeSyncResponse | null;
}

export interface SourceStatement {
  text: string;
  context: string;
  startSeconds: number | null;
  endSeconds: number | null;
}

export interface SourceVideo {
  videoId: string;
  title: string | null;
  url: string;
  publishedAt: string | null;
  discoveredAt: string | null;
  status: YouTubeRecentVideo["status"] | null;
  currentVersionId: number | null;
  latestQuizPercentage: number | null;
  processedAt: string | null;
  claimCount: number;
  sourceStatements: SourceStatement[];
  transcriptFetchStatus?:
    "available" | "unavailable" | "failed" | "removed" | null;
  transcriptLanguage?: string | null;
  transcriptProvider?: string | null;
  transcriptFetchedAt?: string | null;
}

export type ReviewVideoStatus = "needs-review" | "skipped";

export interface ReviewQueueVideo extends Pick<
  SourceVideo,
  "videoId" | "title" | "url" | "publishedAt" | "currentVersionId" | "transcriptFetchStatus"
> {
  status: ReviewVideoStatus;
  sourceKeys: string[];
}

export interface ReviewQueue {
  sources: Array<{ sourceKey: string; name: string }>;
  videos: ReviewQueueVideo[];
}

export interface AskSuggestionSource {
  name: string | null;
  titles: string[];
}

export type QuizTopic = Pick<SourceVideo, "videoId" | "title" | "publishedAt">;

export interface SourceQuiz {
  sourceKey: string;
  topic: QuizTopic;
  url: string;
  versionId: number;
  questions: Array<{
    prompt: string;
    options: string[];
    correctAnswer: string;
    evidence: Pick<SourceStatement, "text" | "startSeconds" | "endSeconds">;
  }>;
}

export interface QuizAttempt extends Omit<SourceQuiz, "questions"> {
  attemptId: string;
  questions: Array<Pick<SourceQuiz["questions"][number], "prompt" | "options">>;
}

export interface QuizResult {
  attemptId: string;
  correctCount: number;
  questionCount: number;
  completedAt: string;
  selectedOptions: number[];
  questions: SourceQuiz["questions"];
}

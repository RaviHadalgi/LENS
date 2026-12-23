import type {
  ChannelMetadata,
  SourceMetadata,
  SourceMetadataStatus,
  SourceBackfill,
  SourceType,
  YouTubeRecentVideo,
} from "../../models/source.model";

export type YouTubeChannelLookup =
  | { kind: "handle"; value: string }
  | { kind: "channel-id"; value: string }
  | { kind: "username"; value: string }
  | { kind: "custom-url"; value: string }
  | null;

export interface DetectedSource {
  platform: "youtube";
  type: SourceType | "unknown";
  url: string;
  externalId: string | null;
  channelLookup: YouTubeChannelLookup;
}

export interface SourceMetadataResult {
  status: SourceMetadataStatus;
  metadata: SourceMetadata | null;
  channel: ChannelMetadata | null;
  message: string | null;
}

export interface YouTubeSyncResult {
  status: "completed" | "needs-review" | "failed";
  channelId: string | null;
  handle: string | null;
  channelUrl: string;
  feedUrl: string | null;
  videos: YouTubeRecentVideo[];
  discoveryMethod?: "data-api";
  historyExhausted?: boolean;
  nextPageToken?: string;
  message: string | null;
}

export interface YouTubeSyncOptions {
  olderThan?: string;
  fallbackOlderThan?: string;
  channel?: ChannelMetadata | null;
  pageToken?: string;
  backfill?: SourceBackfill;
}

export interface YouTubeTranscriptSegment {
  text: string;
  startSeconds: number;
  endSeconds: number | null;
}

export type YouTubeTranscriptResult =
  | {
      status: "available";
      provider: "youtube-public-captions" | "youtube-transcript-plus";
      language: string;
      segments: YouTubeTranscriptSegment[];
      message: null;
    }
  | {
      status: "unavailable" | "failed" | "not-configured";
      provider: "youtube-public-captions" | null;
      language: null;
      segments: [];
      message: string;
    };

export interface YouTubeChannelResolution {
  channelId: string | null;
  handle: string | null;
  channelUrl: string;
  message: string | null;
}

export interface SourceProvider {
  readonly platform: DetectedSource["platform"];

  getMetadata(source: DetectedSource): Promise<SourceMetadataResult>;

  resolveChannel?(source: DetectedSource): Promise<YouTubeChannelResolution>;

  syncChannel?(
    source: DetectedSource,
    state: import("../../models/source.model").YouTubeSyncState | null,
    options?: YouTubeSyncOptions,
  ): Promise<YouTubeSyncResult>;

  getPlaylistVideos?(
    playlistId: string,
    options: YouTubeSyncOptions,
  ): Promise<YouTubeSyncResult>;

  getTranscript?(videoId: string, trigger?: "sync" | "manual-review"): Promise<YouTubeTranscriptResult>;
}

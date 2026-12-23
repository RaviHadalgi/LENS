import { fetchTranscript, type FetchParams } from "youtube-transcript-plus";
import type {
  SourceMetadata,
  YouTubeRecentVideo,
  YouTubeSyncState,
} from "../../models/source.model";
import type {
  DetectedSource,
  SourceMetadataResult,
  SourceProvider,
  YouTubeChannelResolution,
  YouTubeSyncResult,
  YouTubeSyncOptions,
  YouTubeTranscriptResult,
  YouTubeTranscriptSegment,
} from "./source-provider";
import { YouTubeDataApi } from "./youtube-data-api";
import { transcriptInputSchema } from "../video-processing.service";

type FetchImplementation = typeof fetch;

interface YouTubeOEmbedResponse {
  title?: unknown;
  author_name?: unknown;
  author_url?: unknown;
  thumbnail_url?: unknown;
  provider_name?: unknown;
}

interface AtomEntry {
  videoId: string;
  title: string | null;
  publishedAt: string | null;
}

interface YouTubeCaptionTrack {
  baseUrl?: unknown;
  languageCode?: unknown;
  kind?: unknown;
}

interface YouTubeCaptionEvent {
  tStartMs?: unknown;
  dDurationMs?: unknown;
  segs?: unknown;
}

export interface YouTubeSourceProviderOptions {
  fetchImplementation?: FetchImplementation;
  apiKey?: string;
  now?: () => Date;
}

const OEMBED_ENDPOINT = "https://www.youtube.com/oembed";
const RSS_ENDPOINT = "https://www.youtube.com/feeds/videos.xml";
const REQUEST_TIMEOUT_MS = 5_000;
const MAX_CAPTION_TRACK_ATTEMPTS = 3;
const YOUTUBE_CAPTION_HOSTS = new Set([
  "www.youtube.com",
  "youtube.com",
  "m.youtube.com",
]);

/**
 * YouTube Data API when configured, with public metadata and Atom fallback.
 * Transcript review uses caption tracks exposed by the public video page.
 */
export class YouTubeSourceProvider implements SourceProvider {
  readonly platform = "youtube" as const;
  private readonly fetchImplementation: FetchImplementation;
  private readonly dataApi: YouTubeDataApi | null;

  constructor(options: YouTubeSourceProviderOptions = {}) {
    this.fetchImplementation = options.fetchImplementation ?? fetch;
    const apiKey = (options.apiKey ?? process.env.YOUTUBE_API_KEY)?.trim();
    this.dataApi = apiKey
      ? new YouTubeDataApi(apiKey, this.fetchImplementation)
      : null;
  }

  async getMetadata(source: DetectedSource): Promise<SourceMetadataResult> {
    if (source.type === "channel") {
      const channel = await this.dataApi?.getChannel(source);
      if (channel)
        return { status: "available", metadata: null, channel, message: null };
      return this.getChannelMetadata(source);
    }

    const metadata = await this.dataApi?.getMedia(source);
    if (metadata)
      return { status: "available", metadata, channel: null, message: null };

    if (source.type !== "video") {
      return this.unavailable(
        "This source type does not expose metadata through this provider.",
      );
    }

    return this.getVideoMetadata(source);
  }

  private async getChannelMetadata(
    source: DetectedSource,
  ): Promise<SourceMetadataResult> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const response = await this.fetchImplementation(source.url, {
        signal: controller.signal,
        headers: {
          Accept: "text/html,application/xhtml+xml",
          "User-Agent":
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131 Safari/537.36",
        },
      });

      if (!response.ok) {
        return this.unavailable(
          `YouTube channel metadata could not be retrieved (HTTP ${response.status}).`,
        );
      }

      const html = await response.text();

      const channelId = this.extractChannelId(html);

      const name =
        this.extractMetaContent(html, "name", "title") ??
        this.extractMetaContent(html, "property", "og:title");

      const description =
        this.extractMetaContent(html, "name", "description") ??
        this.extractMetaContent(html, "property", "og:description");

      const thumbnailUrl = this.extractMetaContent(
        html,
        "property",
        "og:image",
      );

      if (!channelId || !name) {
        return this.unavailable(
          "Channel metadata could not be extracted from the public YouTube channel page.",
        );
      }

      const handle =
        source.channelLookup?.kind === "handle"
          ? source.channelLookup.value
          : null;

      const fetchedAt = new Date().toISOString();

      return {
        status: "available",
        metadata: null,
        channel: {
          platform: "youtube",
          channelId,
          handle,
          name,
          description,
          thumbnailUrl,
          subscriberCount: null,
          hiddenSubscriberCount: null,
          videoCount: null,
          viewCount: null,
          country: null,
          createdAt: null,
          uploadsPlaylistId: null,
          sourceUrl: source.url,
          provider: "YouTube",
          fetchedAt,
        },
        message: null,
      };
    } catch {
      return this.unavailable(
        "Channel metadata could not be retrieved from the public YouTube channel page.",
      );
    } finally {
      clearTimeout(timeout);
    }
  }

  private extractMetaContent(
    html: string,
    attribute: "name" | "property",
    value: string,
  ): string | null {
    const escapedValue = value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

    const pattern = new RegExp(
      `<meta[^>]+${attribute}=["']${escapedValue}["'][^>]+content=["']([^"']*)["']`,
      "i",
    );

    const match = html.match(pattern);

    return match?.[1]?.trim() || null;
  }

  async syncChannel(
    source: DetectedSource,
    state: YouTubeSyncState | null,
    options?: YouTubeSyncOptions,
  ): Promise<YouTubeSyncResult> {
    if (source.type !== "channel" || !source.channelLookup) {
      return this.failedSync(source.url, "A YouTube channel URL is required.");
    }

    if (source.channelLookup.kind !== "channel-id") {
      return {
        status: "needs-review",
        channelId: state?.channelId ?? null,
        handle: state?.handle ?? null,
        channelUrl: source.url,
        feedUrl: state?.channelId ? this.feedUrl(state.channelId) : null,
        videos: [],
        message:
          "The public YouTube Atom feed requires a channel ID. A handle/custom/legacy URL can be retained, but resolving its channel ID requires a separate YouTube resolver, which is intentionally outside this RSS-only step.",
      };
    }

    const channelId = source.channelLookup.value;
    const feedUrl = this.feedUrl(channelId);
    if (this.dataApi) {
      const supplied = options?.channel;
      const channel =
        supplied?.channelId === channelId && supplied.uploadsPlaylistId
          ? supplied
          : await this.dataApi.getChannel(source);
      const uploads =
        channel && (await this.dataApi.getUploads(channel, options));
      if (uploads) {
        return {
          status: "completed",
          channelId,
          handle: state?.handle ?? channel?.handle ?? null,
          channelUrl: source.url,
          feedUrl,
          videos: uploads.videos,
          discoveryMethod: "data-api",
          nextPageToken: uploads.nextPageToken,
          historyExhausted: uploads.nextPageToken === "",
          message: uploads.videos.length
            ? null
            : "YouTube returned no matching uploads.",
        };
      }
    }

    const entries = await this.fetchFeed(feedUrl);

    if (!entries) {
      return this.failedSync(
        source.url,
        "The YouTube public channel feed could not be retrieved or parsed.",
      );
    }

    const olderThan = options?.fallbackOlderThan ?? options?.olderThan;
    const videos = entries
      .filter(
        (entry) =>
          !olderThan ||
          (entry.publishedAt &&
            Date.parse(entry.publishedAt) < Date.parse(olderThan)),
      )
      .map((entry) => this.toRecentVideo(entry));

    return {
      status: "completed",
      channelId,
      handle: state?.handle ?? null,
      channelUrl: source.url,
      feedUrl,
      videos,
      message:
        options?.backfill === "all"
          ? "Only recent uploads were available through the public feed. A working YouTube API key is needed for older history."
          : videos.length
            ? null
            : "The channel feed returned no video entries.",
    };
  }

  async getPlaylistVideos(
    playlistId: string,
    options: YouTubeSyncOptions,
  ): Promise<YouTubeSyncResult> {
    const url = `https://www.youtube.com/playlist?list=${encodeURIComponent(playlistId)}`;
    const uploads = await this.dataApi?.getPlaylistItems(playlistId, options);
    if (!uploads) {
      return this.failedSync(
        url,
        "YouTube did not provide playlist items. Check the server API key and use an accessible playlist.",
      );
    }
    return {
      status: "completed",
      channelId: null,
      handle: null,
      channelUrl: url,
      feedUrl: null,
      videos: uploads.videos,
      discoveryMethod: "data-api",
      nextPageToken: uploads.nextPageToken,
      historyExhausted: uploads.nextPageToken === "",
      message: null,
    };
  }

  private async getVideoMetadata(
    source: DetectedSource,
  ): Promise<SourceMetadataResult> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const requestUrl = new URL(OEMBED_ENDPOINT);
      requestUrl.searchParams.set("url", source.url);
      requestUrl.searchParams.set("format", "json");
      const response = await this.fetchImplementation(requestUrl, {
        signal: controller.signal,
        headers: { Accept: "application/json" },
      });

      if (!response.ok) {
        return this.unavailable(
          "YouTube metadata is unavailable for this video.",
        );
      }

      const payload = (await response.json()) as YouTubeOEmbedResponse;
      const metadata = this.toMetadata(payload);
      return metadata
        ? { status: "available", metadata, channel: null, message: null }
        : this.unavailable(
            "YouTube returned incomplete metadata for this video.",
          );
    } catch {
      return this.unavailable(
        "LENS could not reach the public YouTube metadata endpoint.",
      );
    } finally {
      clearTimeout(timeout);
    }
  }

  private async fetchFeed(feedUrl: string): Promise<AtomEntry[] | null> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const response = await this.fetchImplementation(feedUrl, {
        signal: controller.signal,
        headers: { Accept: "application/atom+xml, application/xml, text/xml" },
      });

      if (!response.ok) return null;
      const xml = await response.text();
      return this.parseAtomFeed(xml);
    } catch {
      return null;
    } finally {
      clearTimeout(timeout);
    }
  }

  async getTranscript(videoId: string, trigger: "sync" | "manual-review" = "sync"): Promise<YouTubeTranscriptResult> {
    if (trigger === "manual-review" && /^[A-Za-z0-9_-]{11}$/.test(videoId)) {
      const draft = await this.fetchReviewCaptions(videoId);
      if (draft) return draft;
    }
    return this.getPublicTranscript(videoId);
  }

  private async fetchReviewCaptions(videoId: string): Promise<YouTubeTranscriptResult | null> {
    const fetchYouTube = ({ url, method, body, headers, signal, userAgent }: FetchParams, path: string) => {
      const target = new URL(url);
      if (target.protocol !== "https:" || !YOUTUBE_CAPTION_HOSTS.has(target.hostname) ||
          target.port || target.username || target.password || target.pathname !== path) {
        throw new Error("Unexpected YouTube caption endpoint");
      }
      return this.fetchImplementation(target, {
        method, body, signal, redirect: "error",
        headers: { ...(userAgent ? { "User-Agent": userAgent } : {}), ...headers },
      });
    };
    try {
      const captions = await fetchTranscript(videoId, {
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        videoFetch: (params) => fetchYouTube(params, "/watch"),
        playerFetch: (params) => fetchYouTube(params, "/youtubei/v1/player"),
        transcriptFetch: (params) => fetchYouTube(params, "/api/timedtext"),
      });
      const segments = captions.filter(({ text }) => text.trim()).map(({ text, offset, duration }) => ({
        text, startSeconds: offset, endSeconds: offset + duration,
      }));
      const draft = transcriptInputSchema.safeParse({ language: captions[0]?.lang || "und", segments });
      if (!draft.success) return null;
      return {
        status: "available", provider: "youtube-transcript-plus", language: draft.data.language,
        segments, message: null,
      };
    } catch {
      return null;
    }
  }

  private async getPublicTranscript(videoId: string): Promise<YouTubeTranscriptResult> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const watchUrl = new URL("https://www.youtube.com/watch");
      watchUrl.searchParams.set("v", videoId);
      const watchResponse = await this.fetchImplementation(watchUrl, {
        signal: controller.signal,
        redirect: "error",
        headers: {
          Accept: "text/html,application/xhtml+xml",
          "User-Agent":
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131 Safari/537.36",
        },
      });

      if (!watchResponse.ok) {
        return this.failedTranscript(
          "The YouTube video page could not be reached.",
        );
      }

      const tracks = this.extractCaptionTracks(await watchResponse.text());

      if (tracks.length === 0) {
        return this.unavailableTranscript(
          "No public transcript is available for this video.",
        );
      }

      tracks.sort(
        (left, right) =>
          Number(left.kind === "asr") - Number(right.kind === "asr"),
      );

      for (const track of tracks.slice(0, MAX_CAPTION_TRACK_ATTEMPTS)) {
        const segments = await this.readCaptionTrack(
          track.url,
          controller.signal,
        );
        if (segments.length === 0) continue;

        return {
          status: "available",
          provider: "youtube-public-captions",
          language: track.languageCode,
          segments,
          message: null,
        };
      }

      return this.failedTranscript(
        "YouTube returned no usable text from its public caption tracks.",
      );
    } catch {
      return this.failedTranscript(
        "LENS could not retrieve the public YouTube transcript.",
      );
    } finally {
      clearTimeout(timeout);
    }
  }

  private async readCaptionTrack(
    url: URL,
    signal: AbortSignal,
  ): Promise<YouTubeTranscriptSegment[]> {
    try {
      url.searchParams.set("fmt", "json3");
      const response = await this.fetchImplementation(url, {
        signal,
        redirect: "error",
        headers: { Accept: "application/json" },
      });

      return response.ok ? this.parseCaptionEvents(await response.json()) : [];
    } catch {
      return [];
    }
  }

  private extractCaptionTracks(html: string): Array<{
    url: URL;
    languageCode: string;
    kind: string | null;
  }> {
    const marker = '"captionTracks":';
    const markerIndex = html.indexOf(marker);

    if (markerIndex < 0) return [];

    const value = html.slice(markerIndex + marker.length).trimStart();
    if (!value.startsWith("[")) return [];

    let depth = 0;
    let inString = false;
    let escaped = false;
    let end = -1;

    for (let index = 0; index < value.length; index += 1) {
      const character = value[index];

      if (inString) {
        if (escaped) escaped = false;
        else if (character === "\\") escaped = true;
        else if (character === '"') inString = false;
        continue;
      }

      if (character === '"') inString = true;
      else if (character === "[") depth += 1;
      else if (character === "]") {
        depth -= 1;
        if (depth === 0) {
          end = index + 1;
          break;
        }
      }
    }

    if (end < 0) return [];

    try {
      const parsed = JSON.parse(
        value.slice(0, end),
      ) as Array<YouTubeCaptionTrack | null>;
      return parsed.flatMap((track) => {
        if (
          typeof track?.baseUrl !== "string" ||
          typeof track.languageCode !== "string"
        )
          return [];

        const url = URL.parse(track.baseUrl);
        if (
          !url ||
          url.protocol !== "https:" ||
          !YOUTUBE_CAPTION_HOSTS.has(url.hostname) ||
          url.port ||
          url.username ||
          url.password ||
          url.pathname !== "/api/timedtext"
        )
          return [];

        return [
          {
            url,
            languageCode: track.languageCode,
            kind: typeof track.kind === "string" ? track.kind : null,
          },
        ];
      });
    } catch {
      return [];
    }
  }

  private parseCaptionEvents(payload: unknown): YouTubeTranscriptSegment[] {
    if (!payload || typeof payload !== "object") return [];

    const events = (payload as { events?: unknown }).events;
    if (!Array.isArray(events)) return [];

    const captions = events
      .flatMap((value) => {
        if (!value || typeof value !== "object") return [];
        const event = value as YouTubeCaptionEvent;
        if (
          !Array.isArray(event.segs) ||
          typeof event.tStartMs !== "number" ||
          !Number.isFinite(event.tStartMs) ||
          event.tStartMs < 0
        )
          return [];

        const text = event.segs
          .flatMap((segment) =>
            segment &&
            typeof segment === "object" &&
            typeof (segment as { utf8?: unknown }).utf8 === "string"
              ? [(segment as { utf8: string }).utf8]
              : [],
          )
          .join("")
          .replace(/\s+/g, " ")
          .trim();

        if (!text) return [];

        const startSeconds = event.tStartMs / 1_000;
        const duration =
          typeof event.dDurationMs === "number" &&
          Number.isFinite(event.dDurationMs) &&
          event.dDurationMs >= 0
            ? event.dDurationMs / 1_000
            : null;
        return [
          {
            text,
            startSeconds,
            endSeconds: duration === null ? null : startSeconds + duration,
          },
        ];
      })
      .sort((left, right) => left.startSeconds - right.startSeconds);

    const grouped: Array<{
      text: string;
      startSeconds: number;
      endSeconds: number | null;
    }> = [];
    let current: (typeof grouped)[number] | null = null;

    for (const caption of captions) {
      if (!current) {
        current = { ...caption };
        continue;
      }

      const elapsed = caption.startSeconds - current.startSeconds;
      const shouldFlush = current.text.length >= 500 || elapsed >= 30;

      if (shouldFlush) {
        grouped.push(current);
        current = { ...caption };
      } else {
        current.text = `${current.text} ${caption.text}`;
        current.endSeconds = caption.endSeconds;
      }
    }

    if (current) grouped.push(current);
    return grouped;
  }

  private unavailableTranscript(message: string): YouTubeTranscriptResult {
    return {
      status: "unavailable",
      provider: "youtube-public-captions",
      language: null,
      segments: [],
      message,
    };
  }

  private failedTranscript(message: string): YouTubeTranscriptResult {
    return {
      status: "failed",
      provider: "youtube-public-captions",
      language: null,
      segments: [],
      message,
    };
  }

  private parseAtomFeed(xml: string): AtomEntry[] | null {
    const normalized = xml.replace(/^\uFEFF/, "").trim();

    // XML declarations, comments, and whitespace may appear before <feed>.
    const feedStart = normalized.search(/<feed\b/i);
    if (feedStart < 0) return null;

    const feedXml = normalized.slice(feedStart);

    if (!/^<feed\b[^>]*>/i.test(feedXml)) return null;
    if (!/<\/feed>\s*$/i.test(feedXml)) return null;

    const entries = [
      ...feedXml.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi),
    ];

    return entries.flatMap((match) => {
      const body = match[1] ?? "";
      const videoId = this.readTag(body, "yt:videoId");

      if (!videoId) return [];

      return [
        {
          videoId,
          title: this.readTag(body, "title"),
          publishedAt: this.readTag(body, "published"),
        },
      ];
    });
  }

  private readTag(xml: string, tagName: string): string | null {
    const escaped = tagName.replace(":", "\\:");
    const match = xml.match(
      new RegExp(`<${escaped}\\b[^>]*>([\\s\\S]*?)<\\/${escaped}>`, "i"),
    );
    if (!match?.[1]) return null;
    return this.decodeXml(match[1].replace(/^<!\[CDATA\[|\]\]>$/g, "").trim());
  }

  private decodeXml(value: string): string {
    return value
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'");
  }

  private feedUrl(channelId: string): string {
    const url = new URL(RSS_ENDPOINT);
    url.searchParams.set("channel_id", channelId);
    return url.toString();
  }

  private toRecentVideo(entry: AtomEntry): YouTubeRecentVideo {
    return {
      videoId: entry.videoId,
      title: entry.title,
      url: `https://www.youtube.com/watch?v=${entry.videoId}`,
      publishedAt: entry.publishedAt,
    };
  }

  private toMetadata(payload: YouTubeOEmbedResponse): SourceMetadata | null {
    if (
      typeof payload.title !== "string" ||
      typeof payload.author_name !== "string" ||
      typeof payload.author_url !== "string"
    )
      return null;

    return {
      title: payload.title,
      authorName: payload.author_name,
      authorUrl: payload.author_url,
      thumbnailUrl:
        typeof payload.thumbnail_url === "string"
          ? payload.thumbnail_url
          : null,
      providerName:
        typeof payload.provider_name === "string"
          ? payload.provider_name
          : "YouTube",
    };
  }

  private unavailable(message: string): SourceMetadataResult {
    return { status: "unavailable", metadata: null, channel: null, message };
  }

  private failedSync(channelUrl: string, message: string): YouTubeSyncResult {
    return {
      status: "failed",
      channelId: null,
      handle: null,
      channelUrl,
      feedUrl: null,
      videos: [],
      message,
    };
  }

  async resolveChannel(
    source: DetectedSource,
  ): Promise<YouTubeChannelResolution> {
    if (source.type !== "channel" || !source.channelLookup) {
      return {
        channelId: null,
        handle: null,
        channelUrl: source.url,
        message: "A YouTube channel URL is required.",
      };
    }

    if (source.channelLookup.kind === "channel-id") {
      return {
        channelId: source.channelLookup.value,
        handle: null,
        channelUrl: source.url,
        message: null,
      };
    }

    const channel = await this.dataApi?.getChannel(source);
    if (channel) {
      return {
        channelId: channel.channelId,
        handle: channel.handle,
        channelUrl: source.url,
        message: null,
      };
    }

    if (source.channelLookup.kind !== "handle") {
      return {
        channelId: null,
        handle: null,
        channelUrl: source.url,
        message:
          "Only YouTube channel handles and channel ID URLs can be resolved using the public YouTube page.",
      };
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const response = await this.fetchImplementation(source.url, {
        signal: controller.signal,
        headers: {
          Accept: "text/html,application/xhtml+xml",
          "User-Agent":
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131 Safari/537.36",
        },
      });

      if (!response.ok) {
        return {
          channelId: null,
          handle: source.channelLookup.value,
          channelUrl: source.url,
          message: `YouTube channel page returned HTTP ${response.status}.`,
        };
      }

      const html = await response.text();
      const channelId = this.extractChannelId(html);

      if (!channelId) {
        return {
          channelId: null,
          handle: source.channelLookup.value,
          channelUrl: source.url,
          message:
            "The public YouTube channel page did not expose a channel ID.",
        };
      }

      return {
        channelId,
        handle: source.channelLookup.value,
        channelUrl: source.url,
        message: null,
      };
    } catch {
      return {
        channelId: null,
        handle: source.channelLookup.value,
        channelUrl: source.url,
        message: "LENS could not reach the public YouTube channel page.",
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  private extractChannelId(html: string): string | null {
    const patterns = [
      /<meta[^>]+itemprop=["']channelId["'][^>]+content=["'](UC[a-zA-Z0-9_-]+)["']/i,
      /"channelId"\s*:\s*"((?:UC)[a-zA-Z0-9_-]+)"/,
      /\\"channelId\\"\s*:\s*\\"((?:UC)[a-zA-Z0-9_-]+)\\"/,
      /"externalId"\s*:\s*"((?:UC)[a-zA-Z0-9_-]+)"/,
    ];

    for (const pattern of patterns) {
      const match = html.match(pattern);

      if (match?.[1]) {
        return match[1];
      }
    }

    return null;
  }
}

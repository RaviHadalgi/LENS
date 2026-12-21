import type { DetectedSource, YouTubeSyncOptions } from "./source-provider";
import type {
  ChannelMetadata,
  SourceMetadata,
  YouTubeRecentVideo,
} from "../../models/source.model";

const BASE_URL = "https://youtube.googleapis.com/youtube/v3/";
const REQUEST_TIMEOUT_MS = 4_000;
const MAX_HISTORY_PAGES = 20;

interface Thumbnail {
  url?: string;
}

interface Snippet {
  title?: string;
  description?: string;
  channelId?: string;
  channelTitle?: string;
  publishedAt?: string;
  thumbnails?: { high?: Thumbnail; medium?: Thumbnail; default?: Thumbnail };
  country?: string;
}

interface Item {
  id?: string;
  snippet?: Snippet;
  contentDetails?: {
    relatedPlaylists?: { uploads?: string };
    videoId?: string;
    videoPublishedAt?: string;
    itemCount?: number;
    duration?: string;
    caption?: string;
  };
  statistics?: {
    subscriberCount?: string;
    hiddenSubscriberCount?: boolean;
    videoCount?: string;
    viewCount?: string;
  };
  status?: { privacyStatus?: string };
}

interface ListResponse {
  items: Item[];
  nextPageToken?: string;
}

export class YouTubeDataApi {
  constructor(
    private readonly key: string,
    private readonly fetchImplementation: typeof fetch,
  ) {}

  async getChannel(source: DetectedSource): Promise<ChannelMetadata | null> {
    const lookup = source.channelLookup;
    if (!lookup || lookup.kind === "custom-url") return null;

    const filter =
      lookup.kind === "handle"
        ? "forHandle"
        : lookup.kind === "username"
          ? "forUsername"
          : "id";
    const payload = await this.list("channels", {
      [filter]: lookup.value,
      part: "snippet,contentDetails,statistics",
      fields:
        "items(id,snippet(title,description,thumbnails,country,publishedAt),contentDetails/relatedPlaylists/uploads,statistics)",
    });
    const channel = payload?.items[0];
    const snippet = channel?.snippet;
    if (!channel?.id || !snippet?.title) return null;
    const stats = channel.statistics;
    return {
      platform: "youtube",
      channelId: channel.id,
      handle: lookup.kind === "handle" ? lookup.value : null,
      name: snippet.title,
      description: snippet.description ?? null,
      thumbnailUrl: this.thumbnail(snippet),
      subscriberCount: stats?.hiddenSubscriberCount
        ? null
        : this.count(stats?.subscriberCount),
      hiddenSubscriberCount: stats?.hiddenSubscriberCount ?? null,
      videoCount: this.count(stats?.videoCount),
      viewCount: this.count(stats?.viewCount),
      country: snippet.country ?? null,
      createdAt: snippet.publishedAt ?? null,
      uploadsPlaylistId:
        channel.contentDetails?.relatedPlaylists?.uploads ?? null,
      sourceUrl: source.url,
      provider: "YouTube Data API",
      fetchedAt: new Date().toISOString(),
    };
  }

  async getMedia(source: DetectedSource): Promise<SourceMetadata | null> {
    if (
      !source.externalId ||
      (source.type !== "video" && source.type !== "playlist")
    )
      return null;
    const payload = await this.list(
      source.type === "video" ? "videos" : "playlists",
      {
        id: source.externalId,
        part:
          source.type === "video"
            ? "snippet,contentDetails,statistics"
            : "snippet,contentDetails",
        fields:
          "items(snippet(title,description,channelId,channelTitle,thumbnails,publishedAt),contentDetails,statistics/viewCount)",
      },
    );
    const item = payload?.items[0];
    const snippet = item?.snippet;
    if (!item || !snippet?.title || !snippet.channelId || !snippet.channelTitle)
      return null;

    const details = item.contentDetails;
    return {
      title: snippet.title,
      authorName: snippet.channelTitle,
      authorUrl: `https://www.youtube.com/channel/${encodeURIComponent(snippet.channelId)}`,
      thumbnailUrl: this.thumbnail(snippet),
      providerName: "YouTube Data API",
      description: snippet.description ?? null,
      publishedAt: snippet.publishedAt ?? null,
      duration: details?.duration ?? null,
      captionsAvailable:
        details?.caption === undefined ? null : details.caption === "true",
      viewCount: this.count(item.statistics?.viewCount),
      itemCount: details?.itemCount ?? null,
    };
  }

  async getUploads(channel: ChannelMetadata, options: YouTubeSyncOptions = {}) {
    if (!channel.uploadsPlaylistId) return null;
    return this.getPlaylistItems(channel.uploadsPlaylistId, options);
  }

  async getPlaylistItems(
    playlistId: string,
    options: YouTubeSyncOptions = {},
  ): Promise<{ videos: YouTubeRecentVideo[]; nextPageToken: string } | null> {
    const deadline = AbortSignal.timeout(12_000);
    const before = options.olderThan ? Date.parse(options.olderThan) : null;
    const maxPages =
      before !== null ? MAX_HISTORY_PAGES : options.backfill === "all" ? 3 : 1;
    const videos: YouTubeRecentVideo[] = [];
    let pageToken = options.pageToken;
    for (let page = 0; page < maxPages; page++) {
      const payload = await this.list(
        "playlistItems",
        {
          playlistId,
          part: "snippet,contentDetails,status",
          maxResults: "50",
          fields:
            "nextPageToken,items(snippet(title),contentDetails(videoId,videoPublishedAt),status/privacyStatus)",
          ...(pageToken ? { pageToken } : {}),
        },
        deadline,
      );
      if (!payload)
        return videos.length && pageToken
          ? { videos, nextPageToken: pageToken }
          : null;

      videos.push(
        ...payload.items.flatMap((item): YouTubeRecentVideo[] => {
          const id = item?.contentDetails?.videoId;
          const publishedAt = item?.contentDetails?.videoPublishedAt;
          if (
            typeof id !== "string" ||
            !/^[\w-]{11}$/.test(id) ||
            item.status?.privacyStatus === "private" ||
            !publishedAt ||
            !Number.isFinite(Date.parse(publishedAt)) ||
            (before !== null && Date.parse(publishedAt) >= before)
          )
            return [];
          return [
            {
              videoId: id,
              title: item.snippet?.title ?? null,
              url: `https://www.youtube.com/watch?v=${id}`,
              publishedAt,
            },
          ];
        }),
      );

      const next = payload.nextPageToken ?? "";
      if (!next || (before !== null && videos.length))
        return { videos, nextPageToken: next };
      if (next === pageToken) return null;
      pageToken = next;
    }
    return { videos, nextPageToken: pageToken ?? "" };
  }

  private async list(
    resource: "channels" | "videos" | "playlists" | "playlistItems",
    params: Record<string, string>,
    deadline?: AbortSignal,
  ): Promise<ListResponse | null> {
    const url = new URL(resource, BASE_URL);
    url.search = new URLSearchParams(params).toString();
    const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    try {
      const response = await this.fetchImplementation(url, {
        signal: deadline ? AbortSignal.any([deadline, timeout]) : timeout,
        redirect: "error",
        headers: { Accept: "application/json", "X-Goog-Api-Key": this.key },
      });
      if (!response.ok) return null;
      const result = (await response.json()) as Partial<ListResponse> | null;
      return Array.isArray(result?.items)
        ? { items: result.items, nextPageToken: result.nextPageToken }
        : null;
    } catch {
      return null;
    }
  }

  private thumbnail(snippet: Snippet): string | null {
    return (
      snippet.thumbnails?.high?.url ??
      snippet.thumbnails?.medium?.url ??
      snippet.thumbnails?.default?.url ??
      null
    );
  }

  private count(value: string | undefined): number | null {
    return value && /^\d+$/.test(value) && Number.isSafeInteger(Number(value))
      ? Number(value)
      : null;
  }
}

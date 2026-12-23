import type {
  ChannelMetadata,
  SourceVideo,
  SourceBackfill,
  SourceProfile,
  YouTubeRecentVideo,
  YouTubeSyncResponse,
} from "../models/source.model";
import { SourceProviderRegistry } from "./source-providers/source-provider-registry";
import type {
  SourceProvider,
  YouTubeChannelLookup,
  YouTubeTranscriptResult,
  YouTubeSyncOptions,
} from "./source-providers/source-provider";
import {
  detectYouTubeMedia,
  isYouTubeUrl,
} from "./source-providers/youtube-url";
import { YouTubeSourceProvider } from "./source-providers/youtube-source.provider";
import { transcriptInputSchema } from "./video-processing.service";
import {
  YouTubeSyncStore,
  type SourceAccount,
  type UpsertSourceAccountInput,
} from "./youtube-sync.store";

export class YouTubeSyncService {
  private readonly providerRegistry: SourceProviderRegistry;
  private readonly reviewCaptionRequests = new Map<string, Promise<void>>();

  constructor(
    private readonly store = new YouTubeSyncStore(),
    providers: SourceProvider[] = [new YouTubeSourceProvider()],
  ) {
    this.providerRegistry = new SourceProviderRegistry(providers);
  }

  async syncUrl(
    url: string,
    options: {
      older?: boolean;
      channel?: ChannelMetadata | null;
      backfill?: SourceBackfill;
      profile?: SourceProfile;
    } = {},
  ): Promise<YouTubeSyncResponse> {
    const normalizedUrl = url.trim();

    let parsed: URL;

    try {
      parsed = new URL(normalizedUrl);
    } catch {
      return this.failed(normalizedUrl, "Invalid URL.");
    }

    if (!isYouTubeUrl(parsed))
      return this.failed(normalizedUrl, "Use a valid YouTube URL.");
    const media = detectYouTubeMedia(parsed);
    if (media) return this.syncMedia(media, options);

    const detection = this.detectChannel(parsed);

    if (!detection?.channelLookup) {
      return this.failed(
        normalizedUrl,
        "Use a YouTube channel, playlist, or video URL.",
      );
    }

    const detectedSource = {
      platform: "youtube" as const,
      type: "channel" as const,
      url: normalizedUrl,
      externalId: detection.externalId,
      channelLookup: detection.channelLookup,
    };

    const checkedAt = new Date().toISOString();

    /*
     * First resolve the URL to the canonical YouTube channel identity.
     *
     * For a canonical /channel/<id> URL, the channel ID is already known.
     *
     * For handles, custom URLs, and usernames, ask the provider to resolve
     * the real channel ID before creating the canonical source account.
     */
    let channelId: string | null = null;
    let handle: string | null = null;

    if (detection.channelLookup.kind === "channel-id") {
      channelId = detection.channelLookup.value;
    } else if (options.channel?.sourceUrl === normalizedUrl) {
      channelId = options.channel.channelId;
      handle = options.channel.handle;
    } else {
      const resolution =
        await this.providerRegistry.resolveChannel(detectedSource);

      handle =
        resolution.handle ??
        (detection.channelLookup.kind === "handle"
          ? detection.channelLookup.value
          : null);

      if (!resolution.channelId) {
        /*
         * The source itself is still useful even though we could not resolve
         * its canonical YouTube channel ID.
         *
         * Persist it under the URL/lookup identity as needs-review.
         *
         * IMPORTANT:
         * - lastSuccessfulSyncAt remains null.
         * - We do not attempt feed synchronization.
         * - The UI receives the persisted source state instead of sync: null.
         */
        const unresolvedSourceKey = this.lookupSourceKey(
          detection.channelLookup,
        );

        const previous = await this.store.getSourceAccount(unresolvedSourceKey);

        const unresolvedAccount: UpsertSourceAccountInput = {
          sourceKey: unresolvedSourceKey,
          platform: "youtube",
          sourceType: "channel",
          externalId: "",
          url: normalizedUrl,
          handle,
          status: "needs-review",
          profile: options.profile,
          displayName: options.profile?.name,
          lastCheckedAt: checkedAt,
          lastSuccessfulSyncAt: previous?.lastSuccessfulSyncAt ?? null,
        };

        await this.store.upsertSourceAccount(unresolvedAccount);

        return {
          platform: "youtube",
          type: "channel",
          url: normalizedUrl,
          channelId: null,
          handle,
          feedUrl: null,
          status: "needs-review",
          sync: await this.store.getSource(unresolvedSourceKey),
          discovered: [],
          skipped: [],
          newVideos: [],
          message:
            resolution.message ??
            "The YouTube channel could not be resolved to a canonical channel ID.",
        };
      }

      channelId = resolution.channelId;
    }

    if (!channelId) {
      return this.failed(
        normalizedUrl,
        "The YouTube channel could not be resolved to a canonical channel ID.",
      );
    }

    /*
     * The canonical channel ID is the stable source identity.
     *
     * This means:
     *
     *   @OpenAI
     *   /c/OpenAI
     *   /user/OpenAI
     *   /channel/UC...
     *
     * can all eventually map to one source account.
     */
    const sourceKey = this.canonicalSourceKey(channelId);

    const previous = await this.store.getSourceAccount(sourceKey);
    const continuation = options.older || options.backfill === "all";
    if (options.older && previous?.historyCursor === "") {
      return this.exhausted(normalizedUrl, "channel", sourceKey);
    }
    const pageToken = continuation
      ? previous?.historyCursor || undefined
      : undefined;
    const oldestDate = options.older
      ? ((await this.store.getOldestVideoDate(sourceKey)) ?? undefined)
      : undefined;

    const effectiveHandle =
      handle ??
      previous?.handle ??
      (detection.channelLookup.kind === "handle"
        ? detection.channelLookup.value
        : null);

    const resolvedSource = {
      ...detectedSource,
      externalId: channelId,
      channelLookup: {
        kind: "channel-id" as const,
        value: channelId,
      },
    };

    const result = await this.providerRegistry.syncChannel(
      resolvedSource,
      previous ? this.toSyncState(previous) : null,
      {
        channel: options.channel,
        pageToken,
        backfill: options.backfill,
        olderThan: pageToken ? undefined : oldestDate,
        fallbackOlderThan: oldestDate,
      },
    );

    if (result.status !== "completed" || !result.channelId) {
      const status =
        result.status === "completed" ? "needs-review" : result.status;

      /*
       * The canonical identity is known, so persist the source even when
       * synchronization itself fails.
       *
       * Never advance lastSuccessfulSyncAt on an unsuccessful sync.
       */
      const failedAccount: UpsertSourceAccountInput = {
        sourceKey,
        platform: "youtube",
        sourceType: "channel",
        externalId: channelId,
        url: normalizedUrl,
        handle: result.handle ?? effectiveHandle,
        status,
        lastCheckedAt: checkedAt,
        lastSuccessfulSyncAt: previous?.lastSuccessfulSyncAt ?? null,
      };

      await this.store.upsertSourceAccount(failedAccount);

      return {
        platform: "youtube",
        type: "channel",
        url: normalizedUrl,
        channelId: result.channelId ?? channelId,
        handle: result.handle ?? effectiveHandle,
        feedUrl: result.feedUrl,
        status,
        sync: await this.store.getSource(sourceKey),
        discovered: [],
        skipped: [],
        newVideos: [],
        message:
          result.message ??
          (result.status === "completed"
            ? "Channel synchronization requires review."
            : "The YouTube channel synchronization failed."),
      };
    }

    const discovered: YouTubeRecentVideo[] = [];
    const skipped: YouTubeRecentVideo[] = [];

    try {
      for (const video of result.videos) {
        const existingVideo = await this.store.getVideo(video.videoId);

        if (existingVideo) {
          const owner =
            existingVideo.sourceKey && existingVideo.sourceKey !== sourceKey
              ? await this.store.getSourceAccount(existingVideo.sourceKey)
              : null;
          if (
            owner &&
            owner.sourceType !== "channel" &&
            (await this.store.saveSourceVideo(sourceKey, {
              ...video,
              discoveredAt: checkedAt,
            }))
          ) {
            discovered.push({
              ...video,
              discoveredAt: checkedAt,
              status: "discovered",
            });
            continue;
          }
          /*
           * Legacy videos may exist without source ownership.
           *
           * If this sync encounters an unowned legacy video, claim it for
           * the current source. claimVideo() only updates rows whose
           * source_key is NULL, so ownership can never be stolen.
           */
          if (existingVideo.sourceKey === null) {
            const claimed = await this.store.claimVideo(
              video.videoId,
              sourceKey,
            );

            if (claimed) {
              discovered.push({
                ...video,
                discoveredAt: checkedAt,
                status: "discovered",
              });
            } else {
              skipped.push({
                ...video,
                status: "skipped",
              });
            }
          } else {
            /*
             * The video is already owned.
             *
             * Whether it belongs to this source or another source, do not
             * overwrite ownership.
             */
            skipped.push({
              ...video,
              status: "skipped",
            });
          }

          /*
           * The feed is newest-first. A known video marks the point
           * where older entries are already represented in the database.
           */
          if (result.discoveryMethod !== "data-api" && !options.older) break;
          continue;
        }

        const discoveredVideo = {
          ...video,
          discoveredAt: checkedAt,
          status: "discovered" as const,
        };

        if (await this.store.saveSourceVideo(sourceKey, discoveredVideo))
          discovered.push(discoveredVideo);
      }
    } catch {
      /*
       * Videos may have been persisted before the failure.
       *
       * Do not move the successful-sync boundary forward because the entire
       * sync operation did not complete successfully.
       */
      const failedAccount: UpsertSourceAccountInput = {
        sourceKey,
        platform: "youtube",
        sourceType: "channel",
        externalId: result.channelId,
        url: normalizedUrl,
        handle: result.handle ?? effectiveHandle,
        status: "failed",
        lastCheckedAt: checkedAt,
        lastSuccessfulSyncAt: previous?.lastSuccessfulSyncAt ?? null,
      };

      await this.store.upsertSourceAccount(failedAccount);

      return {
        platform: "youtube",
        type: "channel",
        url: normalizedUrl,
        channelId: result.channelId,
        handle: result.handle ?? effectiveHandle,
        feedUrl: result.feedUrl,
        status: "failed",
        sync: await this.store.getSource(sourceKey),
        discovered,
        skipped,
        newVideos: discovered,
        message:
          "The sync was interrupted while persisting discovered videos. The successful sync boundary was not advanced.",
      };
    }

    /*
     * Only now has the synchronization completed successfully.
     *
     * Advance lastSuccessfulSyncAt only at this point.
     */
    const successfulAccount: UpsertSourceAccountInput = {
      sourceKey,
      platform: "youtube",
      sourceType: "channel",
      externalId: result.channelId,
      url: normalizedUrl,
      handle: result.handle ?? effectiveHandle,
      status: "active",
      profile: options.profile,
      displayName: options.profile?.name || options.channel?.name,
      historyCursor:
        continuation || previous?.historyCursor == null
          ? result.nextPageToken
          : undefined,
      lastCheckedAt: checkedAt,
      lastSuccessfulSyncAt: checkedAt,
    };

    await this.store.upsertSourceAccount(successfulAccount);

    await this.loadReviewTranscripts(sourceKey, result.videos);

    const successfulSyncState = await this.store.getSource(sourceKey);

    return {
      platform: "youtube",
      type: "channel",
      sourceKey,
      url: normalizedUrl,
      channelId: result.channelId,
      handle: result.handle ?? effectiveHandle,
      feedUrl: result.feedUrl,
      status: "completed",
      sync: successfulSyncState,
      discovered,
      skipped,
      newVideos: discovered,
      historyExhausted: options.older ? result.historyExhausted : undefined,
      message: result.message,
    };
  }

  private async syncMedia(
    source: NonNullable<ReturnType<typeof detectYouTubeMedia>>,
    options: {
      older?: boolean;
      backfill?: SourceBackfill;
      profile?: SourceProfile;
    },
  ): Promise<YouTubeSyncResponse> {
    const { type, url, externalId } = source;
    const sourceKey = `youtube:${type}:${externalId}`;
    const previous = await this.store.getSourceAccount(sourceKey);
    if (options.older && (type === "video" || previous?.historyCursor === "")) {
      return this.exhausted(url, type, sourceKey);
    }
    const continuation = options.older || options.backfill === "all";
    const readOptions: YouTubeSyncOptions = {
      backfill: options.backfill,
      pageToken: continuation
        ? previous?.historyCursor || undefined
        : undefined,
    };
    const metadata =
      previous && options.older
        ? null
        : (
            await this.providerRegistry.getMetadata({
              ...source,
              platform: "youtube",
            })
          ).metadata;

    let videos: YouTubeRecentVideo[];
    let nextPageToken: string | undefined;
    if (type === "playlist") {
      const result = await this.providerRegistry.getPlaylistVideos(
        externalId,
        readOptions,
      );
      if (result?.status !== "completed") {
        return {
          ...this.failed(
            url,
            result?.message ??
              "Playlist import requires a working YouTube Data API key.",
          ),
          type,
        };
      }
      videos = result.videos;
      nextPageToken = result.nextPageToken;
    } else {
      const saved = await this.store.getVideo(externalId);
      if (!metadata && !saved?.sourceKey) {
        return {
          ...this.failed(
            url,
            "YouTube did not return this video's metadata. Check that the video is available.",
          ),
          type,
        };
      }
      videos = [
        {
          videoId: externalId,
          title: metadata?.title ?? null,
          publishedAt: metadata?.publishedAt ?? null,
          url,
        },
      ];
    }

    const now = new Date().toISOString();
    const discovered: YouTubeRecentVideo[] = [];
    const skipped: YouTubeRecentVideo[] = [];
    for (const video of videos) {
      const imported = {
        ...video,
        discoveredAt: now,
        status: "discovered" as const,
      };
      if (await this.store.saveSourceVideo(sourceKey, imported))
        discovered.push(imported);
      else skipped.push({ ...video, status: "skipped" });
    }
    await this.store.upsertSourceAccount({
      sourceKey,
      platform: "youtube",
      sourceType: type,
      externalId,
      url,
      handle: null,
      status: "active",
      lastCheckedAt: now,
      lastSuccessfulSyncAt: now,
      displayName:
        previous?.displayName ?? metadata?.title ?? options.profile?.name,
      profile: options.profile,
      historyCursor:
        continuation || previous?.historyCursor == null
          ? nextPageToken
          : undefined,
    });
    await this.loadReviewTranscripts(sourceKey, videos);
    return {
      platform: "youtube",
      type,
      sourceKey,
      url,
      channelId: null,
      handle: null,
      feedUrl: null,
      status: "completed",
      sync: null,
      discovered,
      skipped,
      newVideos: discovered,
      historyExhausted: type === "video" || nextPageToken === "",
      message: null,
    };
  }

  private exhausted(
    url: string,
    type: YouTubeSyncResponse["type"],
    sourceKey: string,
  ): YouTubeSyncResponse {
    return {
      ...this.failed(url, "There are no older uploads available from YouTube."),
      type,
      sourceKey,
      status: "completed",
      historyExhausted: true,
    };
  }

  async updateVideoStatus(
    videoId: string,
    sourceKey: string,
    status: NonNullable<YouTubeRecentVideo["status"]>,
  ): Promise<boolean> {
    return this.store.updateVideoStatus(videoId, sourceKey, status);
  }

  async processVideo(videoId: string, sourceKey: string): Promise<boolean> {
    return this.store.updateVideoStatus(videoId, sourceKey, "processing");
  }

  async changeReviewStatus(
    videoId: string,
    sourceKey: string,
    status: "needs-review" | "skipped",
  ): Promise<
    | { status: "updated"; video: SourceVideo }
    | { status: "not-found" }
    | { status: "conflict" }
  > {
    const transition = await this.store.transitionVideoStatus(
      videoId,
      sourceKey,
      status,
    );
    if (transition !== "updated") return { status: transition };

    if (status === "needs-review") {
      let request = this.reviewCaptionRequests.get(videoId);
      if (!request) {
        request = this.loadReviewTranscript(sourceKey, videoId, "manual-review").finally(() => {
          this.reviewCaptionRequests.delete(videoId);
        });
        this.reviewCaptionRequests.set(videoId, request);
      }
      await request;
    }

    const [video] = await this.store.listSourceVideos(sourceKey, videoId);
    return video ? { status: "updated", video } : { status: "not-found" };
  }

  private async loadReviewTranscripts(
    sourceKey: string,
    videos: YouTubeRecentVideo[],
  ): Promise<void> {
    const batchSize = 5;

    for (let offset = 0; offset < videos.length; offset += batchSize) {
      const batch = videos.slice(offset, offset + batchSize);

      await Promise.all(
        batch.map((video) =>
          this.loadReviewTranscript(sourceKey, video.videoId, "sync"),
        ),
      );
    }
  }

  private async loadReviewTranscript(
    sourceKey: string,
    videoId: string,
    trigger: "sync" | "manual-review",
  ): Promise<void> {
    const stored = await this.store.getTranscriptFetch(videoId, sourceKey);
    if (
      !stored ||
      stored.currentVersionId !== null ||
      stored.status === "available" ||
      stored.status === "removed"
    )
      return;

    if (trigger === "manual-review") {
      if (stored.videoStatus !== "needs-review") return;
    } else if (
      stored.status === "unavailable" ||
      stored.videoStatus === "processed" ||
      stored.videoStatus === "processing" ||
      stored.videoStatus === "skipped"
    ) {
      return;
    }

    let transcript: YouTubeTranscriptResult | null;
    try {
      transcript = await this.providerRegistry.getTranscript(
        "youtube",
        videoId,
        trigger,
      );
    } catch {
      transcript = null;
    }

    if (transcript?.status === "not-configured") return;

    const parsed =
      transcript?.status === "available"
        ? transcriptInputSchema.safeParse(transcript)
        : null;
    const draft = parsed?.success ? parsed.data : null;
    await this.store.saveTranscriptFetch(videoId, sourceKey, {
      status: draft
        ? "available"
        : transcript?.status === "unavailable"
          ? "unavailable"
          : "failed",
      provider: transcript?.provider ?? "youtube-public-captions",
      language: draft?.language ?? null,
      segments:
        draft?.segments.map((segment) => ({
          ...segment,
          context: `Automatic YouTube transcript (${draft.language}) · Review required`,
        })) ?? [],
    });
  }

  private detectChannel(url: URL): {
    externalId: string;
    channelLookup: YouTubeChannelLookup;
  } | null {
    const hostname = url.hostname.toLowerCase();

    if (
      !["youtube.com", "www.youtube.com", "m.youtube.com"].includes(hostname)
    ) {
      return null;
    }

    const handle = url.pathname.match(/^\/@([^/]+)\/?$/);

    if (handle) {
      return {
        externalId: `@${handle[1]}`,
        channelLookup: {
          kind: "handle",
          value: `@${handle[1]}`,
        },
      };
    }

    const channelId = url.pathname.match(/^\/channel\/([^/]+)\/?$/);

    if (channelId) {
      return {
        externalId: channelId[1],
        channelLookup: {
          kind: "channel-id",
          value: channelId[1],
        },
      };
    }

    const custom = url.pathname.match(/^\/c\/([^/]+)\/?$/);

    if (custom) {
      return {
        externalId: custom[1],
        channelLookup: {
          kind: "custom-url",
          value: custom[1],
        },
      };
    }

    const username = url.pathname.match(/^\/user\/([^/]+)\/?$/);

    if (username) {
      return {
        externalId: username[1],
        channelLookup: {
          kind: "username",
          value: username[1],
        },
      };
    }

    return null;
  }

  private canonicalSourceKey(channelId: string): string {
    return `youtube:channel-id:${channelId.toLowerCase()}`;
  }

  private lookupSourceKey(lookup: Exclude<YouTubeChannelLookup, null>): string {
    return `youtube:${lookup.kind}:${lookup.value.toLowerCase()}`;
  }

  private toSyncState(account: SourceAccount) {
    return {
      sourceId: account.sourceKey,
      channelId: account.externalId,
      channelUrl: account.url,
      handle: account.handle,
      lastCheckedAt: account.lastCheckedAt,
      lastSuccessfulSyncAt: account.lastSuccessfulSyncAt,
    };
  }

  private failed(url: string, message: string): YouTubeSyncResponse {
    return {
      platform: "youtube",
      type: "channel",
      url,
      channelId: null,
      handle: null,
      feedUrl: null,
      status: "failed",
      sync: null,
      discovered: [],
      skipped: [],
      newVideos: [],
      message,
    };
  }
}

import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";

import { buildAskSuggestions } from "./ask-suggestions.service";
import { YouTubeSyncService } from "./youtube-sync.service";
import { YouTubeSourceProvider } from "./source-providers/youtube-source.provider";
import { YouTubeSyncStore } from "./youtube-sync.store";
import {
  TranscriptProcessingAdapter,
  VideoProcessingService,
} from "./video-processing.service";
import type {
  YouTubeRecentVideo,
  YouTubeSyncState,
} from "../models/source.model";
import type {
  SourceProvider,
  YouTubeSyncResult,
  YouTubeTranscriptResult,
} from "./source-providers/source-provider";

class FakeYouTubeProvider implements SourceProvider {
  readonly platform = "youtube" as const;

  constructor(
    private readonly videos: YouTubeRecentVideo[],
    private readonly channelId = "UCtest",
  ) {}

  async getMetadata() {
    return {
      status: "unavailable" as const,
      metadata: null,
      channel: null,
      message: null,
    };
  }

  async resolveChannel() {
    return {
      channelId: this.channelId,
      handle: "@test",
      channelUrl: "https://youtube.com/channel/UCtest",
      message: null,
    };
  }

  async syncChannel(): Promise<YouTubeSyncResult> {
    return {
      status: "completed",
      channelId: this.channelId,
      handle: "@test",
      channelUrl: "https://youtube.com/channel/UCtest",
      feedUrl: `https://www.youtube.com/feeds/videos.xml?channel_id=${this.channelId}`,
      videos: this.videos,
      message: null,
    };
  }
}

class FakeYouTubeTranscriptProvider extends FakeYouTubeProvider {
  async getTranscript() {
    return {
      status: "available" as const,
      provider: "youtube-public-captions" as const,
      language: "en",
      segments: [
        { text: "Review this transcript.", startSeconds: 3, endSeconds: 8 },
      ],
      message: null,
    };
  }
}

test("persists source sync state and deduplicates by stable videoId", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lens-youtube-sync-"));
  const databasePath = join(directory, "sync.sqlite");

  try {
    const store = new YouTubeSyncStore(databasePath);

    const videos: YouTubeRecentVideo[] = [
      {
        videoId: "AAA",
        title: "Video A",
        url: "https://www.youtube.com/watch?v=AAA",
        publishedAt: "2026-08-28T00:00:00+00:00",
      },
      {
        videoId: "BBB",
        title: "Video B",
        url: "https://www.youtube.com/watch?v=BBB",
        publishedAt: "2026-08-27T00:00:00+00:00",
      },
    ];

    const service = new YouTubeSyncService(store, [
      new FakeYouTubeProvider(videos),
    ]);

    const first = await service.syncUrl("https://youtube.com/channel/UCtest");

    assert.equal(first.status, "completed");
    assert.equal(first.channelId, "UCtest");
    assert.equal(first.discovered.length, 2);
    assert.equal(first.skipped.length, 0);
    assert.equal(first.newVideos.length, 2);

    const persisted = await store.getSource("youtube:channel-id:uctest");

    assert.ok(persisted);
    assert.equal(persisted.channelId, "UCtest");
    assert.equal(persisted.channelUrl, "https://youtube.com/channel/UCtest");
    assert.equal(persisted.handle, "@test");
    assert.ok(persisted.lastCheckedAt);
    assert.ok(persisted.lastSuccessfulSyncAt);

    assert.equal(await store.hasVideo("AAA"), true);
    assert.equal(await store.hasVideo("BBB"), true);
    assert.equal(await store.hasVideo("DOES-NOT-EXIST"), false);

    const second = await service.syncUrl("https://youtube.com/channel/UCtest");

    assert.equal(second.status, "completed");
    assert.equal(second.discovered.length, 0);
    assert.equal(second.skipped.length, 1);
    assert.equal(second.skipped[0]?.videoId, "AAA");
    assert.equal(second.newVideos.length, 0);

    /*
     * Verify that persistence is genuinely SQLite rather than the old
     * JSON-file implementation.
     */
    const db = new DatabaseSync(databasePath);

    const sourceCount = db
      .prepare("SELECT COUNT(*) AS count FROM source_accounts")
      .get() as { count: number | bigint };

    assert.equal(Number(sourceCount.count), 1);

    const sourceAccount = db
      .prepare(
        `
    SELECT
      source_key AS sourceKey,
      platform,
      source_type AS sourceType,
      external_id AS externalId,
      url,
      handle,
      status
    FROM source_accounts
    WHERE source_key = ?
  `,
      )
      .get("youtube:channel-id:uctest") as
      | {
          sourceKey: string;
          platform: string;
          sourceType: string;
          externalId: string;
          url: string;
          handle: string | null;
          status: string;
        }
      | undefined;

    assert.ok(sourceAccount);
    assert.equal(sourceAccount.sourceKey, "youtube:channel-id:uctest");
    assert.equal(sourceAccount.platform, "youtube");
    assert.equal(sourceAccount.sourceType, "channel");
    assert.equal(sourceAccount.externalId, "UCtest");
    assert.equal(sourceAccount.url, "https://youtube.com/channel/UCtest");
    assert.equal(sourceAccount.handle, "@test");
    assert.equal(sourceAccount.status, "active");

    const videoCount = db
      .prepare("SELECT COUNT(*) AS count FROM youtube_videos")
      .get() as { count: number | bigint };

    assert.equal(Number(sourceCount.count), 1);
    assert.equal(Number(videoCount.count), 2);

    db.close();
    await store.close();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("loads an available transcript as a timestamped review draft", async () => {
  const directory = await mkdtemp(
    join(tmpdir(), "lens-youtube-transcript-review-"),
  );
  const databasePath = join(directory, "sync.sqlite");

  try {
    const store = new YouTubeSyncStore(databasePath);
    const service = new YouTubeSyncService(store, [
      new FakeYouTubeTranscriptProvider([
        {
          videoId: "TRANSCRIPT",
          title: "Transcript video",
          url: "https://youtube.com/watch?v=TRANSCRIPT",
          publishedAt: "2026-11-24T00:00:00+00:00",
        },
      ]),
    ]);

    await service.syncUrl("https://youtube.com/channel/UCtest");

    const [video] = await store.listSourceVideos("youtube:channel-id:uctest");
    assert.ok(video);
    assert.equal(video.status, "needs-review");
    assert.equal(video.currentVersionId, null);
    assert.equal(video.transcriptFetchStatus, "available");
    assert.equal(video.transcriptLanguage, "en");
    assert.equal(video.claimCount, 1);
    assert.deepEqual(video.sourceStatements[0], {
      text: "Review this transcript.",
      context: "Automatic YouTube transcript (en) · Review required",
      startSeconds: 3,
      endSeconds: 8,
    });
    const lateFailure = await store.saveTranscriptFetch(
      "TRANSCRIPT",
      "youtube:channel-id:uctest",
      {
        status: "failed",
        provider: "youtube-public-captions",
        language: null,
        segments: [],
      },
    );
    assert.equal(lateFailure, false);

    const deleted = await store.deleteVideoTranscript(
      "TRANSCRIPT",
      "youtube:channel-id:uctest",
    );
    assert.ok(deleted);
    const lateSuccess = await store.saveTranscriptFetch(
      "TRANSCRIPT",
      "youtube:channel-id:uctest",
      {
        status: "available",
        provider: "youtube-public-captions",
        language: "en",
        segments: video.sourceStatements,
      },
    );
    assert.equal(lateSuccess, false);
    const [afterDelete] = await store.listSourceVideos(
      "youtube:channel-id:uctest",
    );
    assert.equal(afterDelete?.status, "needs-review");
    assert.equal(afterDelete?.transcriptFetchStatus, "removed");
    assert.deepEqual(afterDelete?.sourceStatements, []);

    await store.close();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("moving a discovered video to review retries captions that were unavailable on import", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "lens-review-transcript-"));
  const store = new YouTubeSyncStore(join(directory, "sync.sqlite"));
  t.after(async () => {
    await store.close();
    await rm(directory, { recursive: true, force: true });
  });
  const videoId = "TRANSCRIPT";
  const sourceKey = "youtube:channel-id:uctest";
  const video = {
    videoId,
    title: "Transcript video",
    url: "https://www.youtube.com/watch?v=TRANSCRIPT",
    publishedAt: null,
  };
  let attempts = 0;
  const initialProvider = new FakeYouTubeProvider([video]);
  const captionProvider = new FakeYouTubeTranscriptProvider([]);
  const provider = Object.assign(initialProvider, {
    async getTranscript(): Promise<YouTubeTranscriptResult> {
      attempts++;
      if (attempts === 1) {
        return {
          status: "unavailable",
          provider: "youtube-public-captions",
          language: null,
          segments: [],
          message: "No captions yet.",
        };
      }
      return captionProvider.getTranscript();
    },
  });
  const service = new YouTubeSyncService(store, [provider]);
  await service.syncUrl("https://www.youtube.com/channel/UCtest");
  assert.equal(
    (await store.listSourceVideos(sourceKey))[0]?.status,
    "discovered",
  );

  const result = await service.changeReviewStatus(
    videoId,
    sourceKey,
    "needs-review",
  );

  assert.equal(attempts, 2);
  assert.equal(result.status, "updated");
  assert.equal(result.video.status, "needs-review");
  assert.equal(result.video.transcriptLanguage, "en");
  assert.equal(result.video.sourceStatements[0]?.startSeconds, 3);
  assert.equal(result.video.sourceStatements[0]?.endSeconds, 8);
  assert.equal(result.video.currentVersionId, null);
  assert.deepEqual(await store.listProcessingAttempts(videoId, sourceKey), []);
  assert.equal(
    (await store.listSourceVideos(sourceKey))[0]?.transcriptFetchStatus,
    "available",
  );
});

test("caption failure allows review and concurrent retries share one fetch", async (t) => {
  const directory = await mkdtemp(
    join(tmpdir(), "lens-review-caption-failure-"),
  );
  const store = new YouTubeSyncStore(join(directory, "sync.sqlite"));
  t.after(async () => {
    await store.close();
    await rm(directory, { recursive: true, force: true });
  });
  const videoId = "TRANSCRIPT";
  const sourceKey = "youtube:channel-id:uctest";
  await store.upsertVideo(sourceKey, {
    videoId,
    title: null,
    url: "https://www.youtube.com/watch?v=TRANSCRIPT",
    publishedAt: null,
    status: "discovered",
  });
  let attempts = 0;
  const provider = Object.assign(new FakeYouTubeProvider([]), {
    async getTranscript() {
      attempts++;
      if (attempts === 1) throw new Error("YouTube rate-limited the request");
      return new FakeYouTubeTranscriptProvider([]).getTranscript();
    },
  });
  const service = new YouTubeSyncService(store, [provider]);

  assert.equal(
    (await service.changeReviewStatus(videoId, sourceKey, "skipped")).status,
    "updated",
  );
  assert.equal(attempts, 0);
  const result = await service.changeReviewStatus(
    videoId,
    sourceKey,
    "needs-review",
  );

  assert.equal(attempts, 1);
  assert.equal(result.status, "updated");
  assert.equal(result.video.status, "needs-review");
  assert.equal(result.video.transcriptFetchStatus, "failed");
  assert.deepEqual(result.video.sourceStatements, []);

  const retries = await Promise.all([
    service.changeReviewStatus(videoId, sourceKey, "needs-review"),
    service.changeReviewStatus(videoId, sourceKey, "needs-review"),
  ]);
  assert.equal(attempts, 2);
  for (const retry of retries) {
    assert.equal(retry.status, "updated");
    assert.equal(retry.video.status, "needs-review");
    assert.equal(retry.video.currentVersionId, null);
    assert.equal(retry.video.transcriptFetchStatus, "available");
    assert.equal(retry.video.sourceStatements[0]?.startSeconds, 3);
  }
  await service.changeReviewStatus(videoId, sourceKey, "needs-review");
  assert.equal(attempts, 2);
});

test("review inventory shows pending and skipped videos once across linked sources", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "lens-review-queue-"));
  const store = new YouTubeSyncStore(join(directory, "sync.sqlite"));
  t.after(async () => {
    await store.close();
    await rm(directory, { recursive: true, force: true });
  });
  for (const sourceKey of ["first", "second"]) {
    await store.upsertSourceAccount({
      sourceKey,
      platform: "youtube",
      sourceType: "channel",
      externalId: sourceKey,
      handle: `@${sourceKey}`,
      displayName: sourceKey === "first" ? "First source" : null,
      url: `https://youtube.com/@${sourceKey}`,
      status: "active",
      lastCheckedAt: null,
      lastSuccessfulSyncAt: null,
    });
  }
  const pending = {
    videoId: "pending",
    title: "Pending video",
    url: "https://youtube.com/watch?v=pending",
    publishedAt: "2026-11-24T00:00:00Z",
    status: "needs-review" as const,
  };
  await store.saveSourceVideo("first", pending);
  await store.saveSourceVideo("second", pending);
  for (const state of ["skipped", "processed", "discovered", "failed", "processing"] as const) {
    await store.saveSourceVideo("second", { ...pending, videoId: state, status: state });
  }
  await store.upsertVideo("no-saved-source", { ...pending, videoId: "orphan" });

  const queue = await store.listReviewQueue();
  assert.deepEqual(queue.sources.map(({ sourceKey, name }) => [sourceKey, name]), [
    ["first", "First source"],
    ["second", "second"],
  ]);
  assert.deepEqual(queue.videos.map((video) => [video.videoId, video.status, video.sourceKeys]), [
    ["pending", "needs-review", ["first", "second"]],
    ["skipped", "skipped", ["second"]],
  ]);
  assert.ok(queue.videos.every((video) => !Object.hasOwn(video, "sourceStatements")));

  await store.transitionVideoStatus("pending", "second", "skipped");
  assert.equal((await store.listReviewQueue()).videos[0]?.status, "skipped");
  const processor = new VideoProcessingService(
    store,
    new TranscriptProcessingAdapter({
      language: "en",
      segments: [{ text: "Approved transcript", startSeconds: null, endSeconds: null }],
    }),
  );
  await store.transitionVideoStatus("pending", "first", "needs-review");
  assert.equal((await processor.process("pending", "second")).status, "processed");
  assert.deepEqual((await store.listReviewQueue()).videos.map((video) => video.videoId), ["skipped"]);
});

test("Ask suggestions follow saved source topics, ignore skipped titles, and update after removal", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "lens-ask-suggestions-"));
  const store = new YouTubeSyncStore(join(directory, "sync.sqlite"));
  t.after(async () => {
    await store.close();
    await rm(directory, { recursive: true, force: true });
  });

  const getSuggestions = async () => buildAskSuggestions(await store.listAskSuggestionSources());
  assert.deepEqual(await getSuggestions(), []);
  for (const [sourceKey, displayName] of [
    ["cars", "Car maintenance"],
    ["relationships", "Better conversations"],
    ["astronomy", "Night sky"],
  ]) {
    await store.upsertSourceAccount({
      sourceKey,
      platform: "youtube",
      sourceType: "channel",
      externalId: sourceKey,
      url: `https://youtube.com/@${sourceKey}`,
      handle: null,
      displayName,
      status: "active",
      lastCheckedAt: null,
      lastSuccessfulSyncAt: null,
    });
  }
  const saveVideo = (sourceKey: string, videoId: string, title: string, status: YouTubeRecentVideo["status"] = "discovered") =>
    store.saveSourceVideo(sourceKey, {
      videoId, title, status,
      url: `https://youtube.com/watch?v=${videoId}`,
      publishedAt: "2026-12-21T00:00:00Z",
    });
  await saveVideo("cars", "oil", "How to check your oil #shorts");
  await saveVideo("relationships", "dating", "How to communicate in relationships #shorts");
  await saveVideo("astronomy", "saturn", "Why does Saturn have rings? | Night sky");
  await saveVideo("astronomy", "cooking", "Cooking pasta with tomato sauce", "skipped");

  const suggestions = await getSuggestions();
  assert.equal(suggestions.length, 4);
  assert.ok(suggestions.some(({ title }) => title === "What do my sources say about cars?"));
  assert.ok(suggestions.some(({ title }) => title === "What do my sources say about dating and relationships?"));
  assert.ok(suggestions.every(({ title }) => !/cooking|#shorts/i.test(title)));

  await store.deleteSource("cars");
  const updated = await getSuggestions();
  assert.ok(updated.every(({ title }) => !/\bcars\b|your oil/i.test(title)));
  assert.ok(updated.some(({ title }) => title === "Why does Saturn have rings?"));
  assert.ok(updated.some(({ title }) => title === "How do I communicate in relationships?"));

  await store.transitionVideoStatus("dating", "relationships", "skipped");
  assert.deepEqual(await getSuggestions(), [
    { title: "Why does Saturn have rings?", description: "From Night sky" },
  ]);
});

test("Ask suggestions deduplicate shared questions and keep non-English titles", () => {
  const question = "मजबूत रिश्ते कैसे बनाएँ?";
  const suggestions = buildAskSuggestions([
    { name: "First source", titles: [`${question} #shorts`] },
    { name: "Second source", titles: [question, "December 21, 2026"] },
  ]);
  assert.deepEqual(suggestions, [{ title: question, description: "From First source" }]);
});

test("fetches only videos newer than the latest stored YouTube video", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lens-youtube-fetch-latest-"));
  const databasePath = join(directory, "sync.sqlite");

  try {
    const store = new YouTubeSyncStore(databasePath);
    const channelUrl = "https://youtube.com/channel/UCtest";
    const storedVideo: YouTubeRecentVideo = {
      videoId: "STORED",
      title: "Previously stored video",
      url: "https://youtube.com/watch?v=STORED",
      publishedAt: "2026-11-20T00:00:00.000Z",
    };
    const latestVideo: YouTubeRecentVideo = {
      videoId: "LATEST",
      title: "Latest video",
      url: "https://youtube.com/watch?v=LATEST",
      publishedAt: "2026-11-24T00:00:00.000Z",
    };

    const initialSync = new YouTubeSyncService(store, [
      new FakeYouTubeProvider([storedVideo]),
    ]);
    await initialSync.syncUrl(channelUrl);

    const latestSync = new YouTubeSyncService(store, [
      new FakeYouTubeProvider([latestVideo, storedVideo]),
    ]);
    const refreshed = await latestSync.syncUrl(channelUrl);

    assert.equal(refreshed.status, "completed");
    assert.deepEqual(
      refreshed.newVideos.map((video) => video.videoId),
      ["LATEST"],
    );
    assert.deepEqual(
      refreshed.skipped.map((video) => video.videoId),
      ["STORED"],
    );

    const repeated = await latestSync.syncUrl(channelUrl);
    assert.equal(repeated.newVideos.length, 0);
    assert.deepEqual(
      repeated.skipped.map((video) => video.videoId),
      ["LATEST"],
    );

    const stored = await store.listSourceVideos("youtube:channel-id:uctest");
    assert.equal(stored.length, 2);
    assert.deepEqual(
      new Set(stored.map((video) => video.videoId)),
      new Set(["LATEST", "STORED"]),
    );

    await store.close();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("uses keyed uploads pages to extend an existing channel beyond its public feed", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "lens-youtube-api-history-"));
  const store = new YouTubeSyncStore(join(directory, "sync.sqlite"));
  t.after(async () => {
    await store.close();
    await rm(directory, { recursive: true, force: true });
  });
  const channelUrl = "https://youtube.com/@test";
  const sourceKey = "youtube:channel-id:uctest";
  const latestDate = "2026-11-24T00:00:00Z";
  const olderDate = "2026-11-10T00:00:00Z";
  const priorSync = new YouTubeSyncService(store, [
    new FakeYouTubeProvider([
      {
        videoId: "latest00001",
        title: "Latest",
        url: "https://www.youtube.com/watch?v=latest00001",
        publishedAt: latestDate,
      },
    ]),
  ]);
  await priorSync.syncUrl(channelUrl);
  const pageTokens: Array<string | null> = [];
  const provider = new YouTubeSourceProvider({
    apiKey: "fixture-key",
    fetchImplementation: async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname === "/watch") {
        assert.equal(new Headers(init?.headers).has("X-Goog-Api-Key"), false);
        return new Response("<html>No captions</html>");
      }
      assert.equal(url.origin, "https://youtube.googleapis.com");
      assert.equal(
        new Headers(init?.headers).get("X-Goog-Api-Key"),
        "fixture-key",
      );
      assert.equal(url.searchParams.has("key"), false);
      assert.equal(init?.redirect, "error");
      if (url.pathname.endsWith("/channels")) {
        return Response.json({
          items: [
            {
              id: "UCtest",
              snippet: { title: "Test" },
              contentDetails: { relatedPlaylists: { uploads: "UUtest" } },
            },
          ],
        });
      }
      assert.equal(url.searchParams.get("playlistId"), "UUtest");
      const token = url.searchParams.get("pageToken");
      pageTokens.push(token);
      return Response.json({
        items: [
          {
            snippet: { title: token ? "Older" : "Latest" },
            contentDetails: {
              videoId: token ? "older000001" : "latest00001",
              videoPublishedAt: token ? olderDate : latestDate,
            },
          },
        ],
        ...(token ? {} : { nextPageToken: "NEXT" }),
      });
    },
  });
  const service = new YouTubeSyncService(store, [provider]);

  const result = await service.syncUrl(channelUrl, { older: true });

  assert.deepEqual(pageTokens, [null, "NEXT"]);
  assert.equal(result.historyExhausted, true);
  assert.deepEqual(
    result.newVideos.map((video) => video.videoId),
    ["older000001"],
  );
  assert.deepEqual(
    (await store.listSourceVideos(sourceKey)).map((video) => video.videoId),
    ["latest00001", "older000001"],
  );
});

test("shares transcript and skip state across a standalone video and a resumed playlist", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "lens-youtube-media-import-"));
  const database = join(directory, "sync.sqlite");
  const store = new YouTubeSyncStore(database);
  t.after(async () => {
    await store.close();
    await rm(directory, { recursive: true, force: true });
  });
  const pageTokens: Array<string | null> = [];
  let sharedCaptionRequests = 0;
  const provider = new YouTubeSourceProvider({
    apiKey: "fixture-key",
    fetchImplementation: async (input) => {
      const url = new URL(String(input));
      if (url.pathname === "/oembed") {
        return Response.json({
          title: "Shared video",
          author_name: "Creator",
          author_url: "https://www.youtube.com/@test",
          provider_name: "YouTube",
        });
      }
      if (url.pathname === "/watch") {
        if (url.searchParams.get("v") === "shared00001") sharedCaptionRequests++;
        return new Response("<html>No captions</html>");
      }
      if (url.pathname.endsWith("/videos"))
        return new Response(null, { status: 403 });
      if (url.pathname.endsWith("/playlists")) {
        return Response.json({
          items: [
            {
              snippet: {
                title: "Playlist",
                channelId: "UCtest",
                channelTitle: "Creator",
              },
            },
          ],
        });
      }
      assert.equal(url.pathname, "/youtube/v3/playlistItems");
      const token = url.searchParams.get("pageToken");
      pageTokens.push(token);
      return Response.json({
        items: [
          {
            snippet: { title: token ? "Older video" : "Shared video" },
            contentDetails: {
              videoId: token ? "older000001" : "shared00001",
              videoPublishedAt: token
                ? "2026-11-10T00:00:00Z"
                : "2026-11-24T00:00:00Z",
            },
          },
        ],
        ...(token ? {} : { nextPageToken: "NEXT" }),
      });
    },
  });
  const service = new YouTubeSyncService(store, [provider]);
  const videoKey = "youtube:video:shared00001";
  const playlistKey = "youtube:playlist:PLtest";
  const playlistUrl = "https://www.youtube.com/playlist?list=PLtest";

  assert.equal(
    (await service.syncUrl("https://youtu.be/shared00001")).sourceKey,
    videoKey,
  );
  assert.equal(
    (await service.syncUrl("https://www.youtube.com/shorts/shared00001"))
      .newVideos.length,
    0,
  );
  assert.equal((await service.syncUrl(playlistUrl)).sourceKey, playlistKey);
  assert.deepEqual(pageTokens, [null]);
  assert.equal(
    (await store.getSourceAccount(playlistKey))?.displayName,
    "Playlist",
  );
  assert.equal(
    (await store.getSourceAccount(playlistKey))?.historyCursor,
    "NEXT",
  );
  const profile = {
    name: "Renamed playlist",
    userNotes: "Keep this reference.",
    selfDescription: "",
    education: "",
    professionalExperience: "",
    relevantExpertise: "",
    perspective: "",
    evidenceStyle: "",
    userPerspective: "",
    userRelevantFor: "",
  };
  assert.equal(await store.updateSourceProfile(playlistKey, profile), true);
  assert.equal(
    (await store.listSourceVideos(playlistKey))[0]?.videoId,
    "shared00001",
  );

  assert.equal(
    await store.transitionVideoStatus(
      "shared00001",
      playlistKey,
      "needs-review",
    ),
    "updated",
  );
  const processor = new VideoProcessingService(
    store,
    new TranscriptProcessingAdapter({
      language: "en",
      segments: [
        { text: "A shared transcript.", startSeconds: null, endSeconds: null },
      ],
    }),
  );
  assert.equal(
    (await processor.process("shared00001", playlistKey)).status,
    "processed",
  );
  assert.equal(
    (await store.listSourceVideos(videoKey))[0]?.sourceStatements[0]?.text,
    "A shared transcript.",
  );
  const [processedVideo] = await store.listSourceVideos(videoKey);
  const captionRequestsBeforeSkip = sharedCaptionRequests;
  const skipped = await service.changeReviewStatus("shared00001", playlistKey, "skipped");
  assert.equal(skipped.status, "updated");
  assert.deepEqual(skipped.video, { ...processedVideo, status: "skipped" });
  assert.equal(sharedCaptionRequests, captionRequestsBeforeSkip);

  await store.close();
  const older = await service.syncUrl(playlistUrl, { older: true });
  assert.equal(older.historyExhausted, true);
  assert.deepEqual(pageTokens, [null, "NEXT"]);
  assert.deepEqual(
    (await store.getSourceAccount(playlistKey))?.profile,
    profile,
  );
  assert.equal(
    (await store.getSourceAccount(playlistKey))?.displayName,
    profile.name,
  );
  assert.deepEqual(
    older.newVideos.map((video) => video.videoId),
    ["older000001"],
  );
  assert.equal(
    (await service.syncUrl(playlistUrl, { older: true })).newVideos.length,
    0,
  );
  assert.deepEqual(pageTokens, [null, "NEXT"]);

  assert.deepEqual((await store.listSourceVideos(videoKey))[0], { ...processedVideo, status: "skipped" });
  const restored = await service.changeReviewStatus("shared00001", videoKey, "needs-review");
  assert.equal(restored.status, "updated");
  assert.deepEqual(restored.video, { ...processedVideo, status: "needs-review" });
  assert.equal(sharedCaptionRequests, captionRequestsBeforeSkip);

  assert.equal((await store.deleteSource(videoKey))?.deletedVideos, 0);
  assert.equal(
    (await store.listSourceVideos(playlistKey)).find(
      (video) => video.videoId === "shared00001",
    )?.sourceStatements[0]?.text,
    "A shared transcript.",
  );
  assert.equal((await store.deleteSource(playlistKey))?.deletedVideos, 2);
  assert.equal(await store.getVideo("shared00001"), null);
});

test("reports content inventory only for videos owned by each source", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lens-youtube-inventory-"));
  const databasePath = join(directory, "sync.sqlite");

  try {
    const store = new YouTubeSyncStore(databasePath);

    await store.getVideo("inventory-initialize");

    const db = new DatabaseSync(databasePath);

    db.prepare(
      `
      INSERT INTO source_accounts (
        source_key,
        platform,
        source_type,
        external_id,
        url,
        handle,
        status,
        last_checked_at,
        last_successful_sync_at,
        created_at,
        updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
    ).run(
      "youtube:channel-id:source-a",
      "youtube",
      "channel",
      "UCA",
      "https://youtube.com/channel/UCA",
      "@sourceA",
      "active",
      null,
      null,
      "2026-08-30T00:00:00.000Z",
      "2026-08-30T00:00:00.000Z",
    );

    db.prepare(
      `
      INSERT INTO source_accounts (
        source_key,
        platform,
        source_type,
        external_id,
        url,
        handle,
        status,
        last_checked_at,
        last_successful_sync_at,
        created_at,
        updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
    ).run(
      "youtube:channel-id:source-b",
      "youtube",
      "channel",
      "UCB",
      "https://youtube.com/channel/UCB",
      "@sourceB",
      "active",
      null,
      null,
      "2026-08-30T00:00:00.000Z",
      "2026-08-30T00:00:00.000Z",
    );

    db.prepare(
      `
      INSERT INTO youtube_videos (
        source_key,
        video_id,
        title,
        url,
        published_at,
        discovered_at,
        status
      )
      VALUES
        (?, ?, ?, ?, ?, ?, ?),
        (?, ?, ?, ?, ?, ?, ?),
        (?, ?, ?, ?, ?, ?, ?)
      `,
    ).run(
      "youtube:channel-id:source-a",
      "A-1",
      "Source A video 1",
      "https://youtube.com/watch?v=A-1",
      "2026-08-29T00:00:00.000Z",
      "2026-08-30T00:00:00.000Z",
      "discovered",

      "youtube:channel-id:source-a",
      "A-2",
      "Source A video 2",
      "https://youtube.com/watch?v=A-2",
      "2026-08-28T00:00:00.000Z",
      "2026-08-30T00:00:00.000Z",
      "discovered",

      "youtube:channel-id:source-b",
      "B-1",
      "Source B video 1",
      "https://youtube.com/watch?v=B-1",
      "2026-08-27T00:00:00.000Z",
      "2026-08-30T00:00:00.000Z",
      "discovered",
    );

    db.prepare(
      `
      INSERT INTO youtube_videos (
        source_key,
        video_id,
        title,
        url,
        published_at,
        discovered_at,
        status
      )
      VALUES (NULL, ?, ?, ?, ?, NULL, NULL)
      `,
    ).run(
      "LEGACY-UNOWNED",
      "Legacy unowned video",
      "https://youtube.com/watch?v=LEGACY-UNOWNED",
      "2026-08-26T00:00:00.000Z",
    );

    db.close();

    const sources = await store.listSourceAccounts();

    const sourceA = sources.find(
      (source) => source.sourceKey === "youtube:channel-id:source-a",
    );

    const sourceB = sources.find(
      (source) => source.sourceKey === "youtube:channel-id:source-b",
    );

    assert.ok(sourceA);
    assert.ok(sourceB);

    assert.equal(sourceA.contentCount, 2);
    assert.equal(sourceB.contentCount, 1);

    /*
     * The unowned legacy video must not appear in either
     * source's inventory.
     */
    assert.equal(
      sources.reduce((total, source) => total + source.contentCount, 0),
      3,
    );

    await store.close();
  } finally {
    await rm(directory, {
      recursive: true,
      force: true,
    });
  }
});

test("lists only content owned by the requested source", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lens-youtube-content-"));
  const databasePath = join(directory, "sync.sqlite");

  try {
    const store = new YouTubeSyncStore(databasePath);

    await store.getVideo("initialize");

    const db = new DatabaseSync(databasePath);

    db.prepare(
      `
      INSERT INTO youtube_videos (
        source_key,
        video_id,
        title,
        url,
        published_at,
        discovered_at,
        status
      )
      VALUES
        (?, ?, ?, ?, ?, ?, ?),
        (?, ?, ?, ?, ?, ?, ?),
        (?, ?, ?, ?, ?, ?, ?)
      `,
    ).run(
      "youtube:channel-id:source-a",
      "A-1",
      "A newest",
      "https://youtube.com/watch?v=A-1",
      "2026-08-30T00:00:00.000Z",
      "2026-08-30T01:00:00.000Z",
      "discovered",

      "youtube:channel-id:source-a",
      "A-2",
      "A older",
      "https://youtube.com/watch?v=A-2",
      "2026-08-29T00:00:00.000Z",
      "2026-08-29T01:00:00.000Z",
      "processed",

      "youtube:channel-id:source-b",
      "B-1",
      "B video",
      "https://youtube.com/watch?v=B-1",
      "2026-08-31T00:00:00.000Z",
      "2026-08-31T01:00:00.000Z",
      "discovered",
    );

    db.close();

    const videos = await store.listSourceVideos("youtube:channel-id:source-a");

    assert.equal(videos.length, 2);
    assert.equal(videos[0]?.videoId, "A-1");
    assert.equal(videos[1]?.videoId, "A-2");
    assert.equal(videos[0]?.title, "A newest");
    assert.equal(videos[1]?.status, "processed");

    await store.close();
  } finally {
    await rm(directory, {
      recursive: true,
      force: true,
    });
  }
});

test("claims unowned legacy videos without allowing ownership to be stolen", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lens-youtube-ownership-"));
  const databasePath = join(directory, "sync.sqlite");

  try {
    const store = new YouTubeSyncStore(databasePath);
    await store.getVideo("LEGACY-VIDEO");
    /*
     * Create the video directly as an unowned legacy record.
     */
    const db = new DatabaseSync(databasePath);

    db.prepare(
      `
      INSERT INTO youtube_videos (
        source_key,
        video_id,
        title,
        url,
        published_at,
        discovered_at,
        status
      )
      VALUES (NULL, ?, ?, ?, ?, NULL, NULL)
      `,
    ).run(
      "LEGACY-VIDEO",
      "Legacy Video",
      "https://www.youtube.com/watch?v=LEGACY-VIDEO",
      "2026-08-28T00:00:00+00:00",
    );

    db.close();

    const unowned = await store.getVideo("LEGACY-VIDEO");

    assert.ok(unowned);
    assert.equal(unowned.sourceKey, null);

    /*
     * Source A claims the legacy video.
     */
    const claimedByA = await store.claimVideo(
      "LEGACY-VIDEO",
      "youtube:channel-id:source-a",
    );

    assert.equal(claimedByA, true);

    const ownedByA = await store.getVideo("LEGACY-VIDEO");

    assert.ok(ownedByA);
    assert.equal(ownedByA.sourceKey, "youtube:channel-id:source-a");

    /*
     * Source B must not be able to steal ownership.
     */
    const claimedByB = await store.claimVideo(
      "LEGACY-VIDEO",
      "youtube:channel-id:source-b",
    );

    assert.equal(claimedByB, false);

    const finalOwnership = await store.getVideo("LEGACY-VIDEO");

    assert.ok(finalOwnership);
    assert.equal(finalOwnership.sourceKey, "youtube:channel-id:source-a");
  } finally {
    /*
     * Temporary database is isolated under tmpdir().
     */
  }
});

test("lists videos only for the owning source", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lens-source-inventory-"));
  const databasePath = join(directory, "inventory.sqlite");

  try {
    const store = new YouTubeSyncStore(databasePath);

    await store.upsertSourceAccount({
      sourceKey: "youtube:channel-id:source-a",
      platform: "youtube",
      sourceType: "channel",
      externalId: "SOURCE-A",
      url: "https://youtube.com/channel/SOURCE-A",
      handle: "@sourcea",
      status: "active",
      lastCheckedAt: null,
      lastSuccessfulSyncAt: null,
    });

    await store.upsertSourceAccount({
      sourceKey: "youtube:channel-id:source-b",
      platform: "youtube",
      sourceType: "channel",
      externalId: "SOURCE-B",
      url: "https://youtube.com/channel/SOURCE-B",
      handle: "@sourceb",
      status: "active",
      lastCheckedAt: null,
      lastSuccessfulSyncAt: null,
    });

    await store.upsertVideo("youtube:channel-id:source-a", {
      videoId: "AAA",
      title: "Source A video",
      url: "https://youtube.com/watch?v=AAA",
      publishedAt: "2026-08-30T00:00:00+00:00",
    });

    await store.upsertVideo("youtube:channel-id:source-b", {
      videoId: "BBB",
      title: "Source B video",
      url: "https://youtube.com/watch?v=BBB",
      publishedAt: "2026-08-29T00:00:00+00:00",
    });

    const sourceAVideos = await store.listSourceVideos(
      "youtube:channel-id:source-a",
    );

    assert.equal(sourceAVideos.length, 1);
    assert.equal(sourceAVideos[0]?.videoId, "AAA");
    assert.equal(sourceAVideos[0]?.title, "Source A video");

    const sourceBVideos = await store.listSourceVideos(
      "youtube:channel-id:source-b",
    );

    assert.equal(sourceBVideos.length, 1);
    assert.equal(sourceBVideos[0]?.videoId, "BBB");
  } finally {
    // close/cleanup according to the existing test pattern
  }
});

test("does not advance successful sync state when channel ID cannot be resolved", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lens-youtube-sync-"));
  const databasePath = join(directory, "sync.sqlite");

  try {
    const store = new YouTubeSyncStore(databasePath);

    const provider: SourceProvider = {
      platform: "youtube",

      async getMetadata() {
        return {
          status: "unavailable",
          metadata: null,
          channel: null,
          message: null,
        };
      },

      async resolveChannel() {
        return {
          channelId: null,
          handle: "@OpenAI",
          channelUrl: "https://youtube.com/@OpenAI",
          message: "Unable to resolve the channel ID.",
        };
      },

      async syncChannel() {
        throw new Error("syncChannel should not be called");
      },
    };

    const service = new YouTubeSyncService(store, [provider]);

    const result = await service.syncUrl("https://youtube.com/@OpenAI");

    assert.equal(result.status, "needs-review");
    assert.equal(result.channelId, null);
    assert.equal(result.handle, "@OpenAI");
    assert.match(result.message ?? "", /Unable to resolve the channel ID/);

    const source = await store.getSource("youtube:handle:@openai");

    assert.ok(source);
    assert.equal(source.channelId, "");
    assert.equal(source.lastSuccessfulSyncAt, null);

    await store.close();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("updates the processing status of an owned video", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lens-youtube-video-status-"));
  const databasePath = join(directory, "sync.sqlite");

  try {
    const store = new YouTubeSyncStore(databasePath);

    await store.upsertVideo("youtube:channel-id:source-a", {
      videoId: "STATUS-1",
      title: "Status test video",
      url: "https://youtube.com/watch?v=STATUS-1",
      publishedAt: "2026-08-30T00:00:00.000Z",
      status: "discovered",
    });

    await store.updateVideoStatus(
      "STATUS-1",
      "youtube:channel-id:source-a",
      "processed",
    );

    const videos = await store.listSourceVideos("youtube:channel-id:source-a");

    assert.equal(videos.length, 1);
    assert.equal(videos[0]?.videoId, "STATUS-1");
    assert.equal(videos[0]?.status, "processed");

    await store.close();
  } finally {
    await rm(directory, {
      recursive: true,
      force: true,
    });
  }
});

test("starts processing an owned video", async () => {
  const directory = await mkdtemp(
    join(tmpdir(), "lens-youtube-video-processing-"),
  );
  const databasePath = join(directory, "sync.sqlite");

  try {
    const store = new YouTubeSyncStore(databasePath);
    const service = new YouTubeSyncService(store);

    const sourceKey = "youtube:channel-id:test";
    const videoId = "video-processing-test";

    await store.upsertVideo(sourceKey, {
      videoId,
      title: "Processing test",
      url: `https://youtube.com/watch?v=${videoId}`,
      publishedAt: null,
      status: "needs-review",
    });

    const result = await service.processVideo(videoId, sourceKey);

    assert.equal(result, true);

    const videos = await store.listSourceVideos(sourceKey);

    assert.equal(videos.length, 1);
    assert.equal(videos[0]?.status, "processing");

    await store.close();
  } finally {
    await rm(directory, {
      recursive: true,
      force: true,
    });
  }
});

test("does not start processing a video owned by another source", async () => {
  const directory = await mkdtemp(
    join(tmpdir(), "lens-youtube-video-processing-ownership-"),
  );
  const databasePath = join(directory, "sync.sqlite");

  try {
    const store = new YouTubeSyncStore(databasePath);
    const service = new YouTubeSyncService(store);

    const sourceKey = "youtube:channel-id:test";
    const otherSourceKey = "youtube:channel-id:other";
    const videoId = "video-processing-ownership-test";

    await store.upsertVideo(sourceKey, {
      videoId,
      title: "Ownership test",
      url: `https://youtube.com/watch?v=${videoId}`,
      publishedAt: null,
      status: "needs-review",
    });

    const result = await service.processVideo(videoId, otherSourceKey);

    assert.equal(result, false);

    const videos = await store.listSourceVideos(sourceKey);

    assert.equal(videos.length, 1);
    assert.equal(videos[0]?.status, "needs-review");

    await store.close();
  } finally {
    await rm(directory, {
      recursive: true,
      force: true,
    });
  }
});
test("does not update processing status when the source does not own the video", async () => {
  const directory = await mkdtemp(
    join(tmpdir(), "lens-youtube-video-status-ownership-"),
  );
  const databasePath = join(directory, "sync.sqlite");

  try {
    const store = new YouTubeSyncStore(databasePath);

    await store.upsertVideo("youtube:channel-id:source-a", {
      videoId: "OWNED-STATUS-1",
      title: "Owned status test video",
      url: "https://youtube.com/watch?v=OWNED-STATUS-1",
      publishedAt: "2026-08-30T00:00:00.000Z",
      status: "discovered",
    });

    const updated = await store.updateVideoStatus(
      "OWNED-STATUS-1",
      "youtube:channel-id:source-b",
      "processed",
    );

    assert.equal(updated, false);

    const videos = await store.listSourceVideos("youtube:channel-id:source-a");

    assert.equal(videos.length, 1);
    assert.equal(videos[0]?.status, "discovered");

    await store.close();
  } finally {
    await rm(directory, {
      recursive: true,
      force: true,
    });
  }
});

test("deletes a source and all of its associated data without affecting other sources", async () => {
  const directory = await mkdtemp(
    join(tmpdir(), "lens-youtube-source-delete-"),
  );
  const databasePath = join(directory, "sync.sqlite");

  try {
    const store = new YouTubeSyncStore(databasePath);
    const sourceKey = "youtube:channel-id:delete-me";
    const otherSourceKey = "youtube:channel-id:keep-me";

    await store.upsertSourceAccount({
      sourceKey,
      platform: "youtube",
      sourceType: "channel",
      externalId: "UCdelete",
      url: "https://youtube.com/channel/UCdelete",
      handle: "@delete-me",
      status: "active",
      lastCheckedAt: null,
      lastSuccessfulSyncAt: null,
    });
    await store.upsertSourceAccount({
      sourceKey: otherSourceKey,
      platform: "youtube",
      sourceType: "channel",
      externalId: "UCkeep",
      url: "https://youtube.com/channel/UCkeep",
      handle: "@keep-me",
      status: "active",
      lastCheckedAt: null,
      lastSuccessfulSyncAt: null,
    });
    await store.upsertVideo(sourceKey, {
      videoId: "DELETE-VIDEO",
      title: "Delete this video",
      url: "https://youtube.com/watch?v=DELETE-VIDEO",
      publishedAt: null,
      status: "needs-review",
    });
    await store.upsertVideo(otherSourceKey, {
      videoId: "KEEP-VIDEO",
      title: "Keep this video",
      url: "https://youtube.com/watch?v=KEEP-VIDEO",
      publishedAt: null,
      status: "discovered",
    });

    const processing = new VideoProcessingService(
      store,
      new TranscriptProcessingAdapter({
        language: "en",
        segments: [
          {
            text: "Stored source statement.",
            startSeconds: null,
            endSeconds: null,
          },
        ],
      }),
    );
    const processed = await processing.process("DELETE-VIDEO", sourceKey);
    assert.equal(processed.status, "processed");

    const deleted = await store.deleteSource(sourceKey);

    assert.deepEqual(deleted, {
      sourceKey,
      deletedVideos: 1,
      deletedProcessingAttempts: 1,
      deletedContentVersions: 1,
    });
    assert.equal(await store.getSourceAccount(sourceKey), null);
    assert.equal(await store.hasVideo("DELETE-VIDEO"), false);
    assert.deepEqual(
      await store.listProcessingAttempts("DELETE-VIDEO", sourceKey),
      [],
    );
    assert.deepEqual(
      await store.listContentVersions("DELETE-VIDEO", sourceKey),
      [],
    );

    assert.ok(await store.getSourceAccount(otherSourceKey));
    assert.equal(await store.hasVideo("KEEP-VIDEO"), true);
    assert.equal(await store.deleteSource(sourceKey), null);

    await store.close();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

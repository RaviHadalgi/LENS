import assert from "node:assert/strict";
import test from "node:test";

import { YouTubeSourceProvider } from "./youtube-source.provider";

function response(
  status: number,
  body: string | unknown,
  contentType = "application/xml",
): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
    json: async () => body,
    headers: new Headers({ "content-type": contentType }),
  } as Response;
}

const feed = `<?xml version="1.0"?><feed xmlns:yt="http://www.youtube.com/xml/schemas/2015"><title>OpenAI</title><entry><id>yt:video:AAA</id><yt:videoId>AAA</yt:videoId><title>Video A</title><published>2026-08-28T10:00:00+00:00</published></entry><entry><id>yt:video:BBB</id><yt:videoId>BBB</yt:videoId><title>Video B</title><published>2026-08-20T10:00:00+00:00</published></entry></feed>`;

test("returns keyed video metadata including caption availability", async () => {
  const provider = new YouTubeSourceProvider({
    apiKey: "fixture-key",
    fetchImplementation: async (input) => {
      const url = new URL(String(input));
      assert.equal(url.pathname, "/youtube/v3/videos");
      assert.equal(url.searchParams.get("id"), "latest00001");
      return Response.json({
        items: [
          {
            snippet: {
              title: "Video",
              channelId: "UCtest",
              channelTitle: "Test",
            },
            contentDetails: { duration: "PT3M", caption: "true" },
            statistics: { viewCount: "123" },
          },
        ],
      });
    },
  });
  const result = await provider.getMetadata({
    platform: "youtube",
    type: "video",
    externalId: "latest00001",
    url: "https://www.youtube.com/watch?v=latest00001",
    channelLookup: null,
  });
  assert.equal(result.status, "available");
  assert.equal(result.metadata?.captionsAvailable, true);
  assert.equal(result.metadata?.duration, "PT3M");
  assert.equal(result.metadata?.viewCount, 123);
});

test("falls back to the public channel feed if the Data API rejects the key", async () => {
  const requests: string[] = [];
  const provider = new YouTubeSourceProvider({
    apiKey: "fixture-key",
    fetchImplementation: async (input, init) => {
      const url = new URL(String(input));
      requests.push(url.hostname);
      if (url.hostname === "youtube.googleapis.com")
        return Response.json({}, { status: 403 });
      assert.equal(new Headers(init?.headers).has("X-Goog-Api-Key"), false);
      return response(200, feed);
    },
  });
  const result = await provider.syncChannel(
    {
      platform: "youtube",
      type: "channel",
      externalId: "UCtest",
      url: "https://www.youtube.com/channel/UCtest",
      channelLookup: { kind: "channel-id", value: "UCtest" },
    },
    null,
  );
  assert.equal(result.status, "completed");
  assert.deepEqual(
    result.videos.map((video) => video.videoId),
    ["AAA", "BBB"],
  );
  assert.deepEqual(requests, ["youtube.googleapis.com", "www.youtube.com"]);
});

test("reads channel RSS/Atom entries for a channel ID", async () => {
  const provider = new YouTubeSourceProvider({
    fetchImplementation: async () =>
      new Response(
        `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom"
      xmlns:yt="http://www.youtube.com/xml/schemas/2015">
  <title>OpenAI</title>
  <yt:channelId>UCtest</yt:channelId>

  <entry>
    <id>yt:video:A</id>
    <yt:videoId>A</yt:videoId>
    <yt:channelId>UCtest</yt:channelId>
    <title>Video A</title>
    <published>2026-08-28T00:00:00+00:00</published>
    <link rel="alternate" href="https://www.youtube.com/watch?v=A"/>
  </entry>

  <entry>
    <id>yt:video:B</id>
    <yt:videoId>B</yt:videoId>
    <yt:channelId>UCtest</yt:channelId>
    <title>Video B</title>
    <published>2026-08-20T00:00:00+00:00</published>
    <link rel="alternate" href="https://www.youtube.com/watch?v=B"/>
  </entry>
</feed>`,
        {
          status: 200,
          headers: { "content-type": "application/atom+xml" },
        },
      ),
  });

  const result = await provider.syncChannel(
    {
      platform: "youtube",
      type: "channel",
      url: "https://www.youtube.com/channel/UCtest",
      externalId: "UCtest",
      channelLookup: {
        kind: "channel-id",
        value: "UCtest",
      },
    },
    null,
  );

  assert.equal(result.status, "completed");
  assert.equal(result.channelId, "UCtest");
  assert.equal(result.videos.length, 2);

  assert.deepEqual(result.videos[0], {
    videoId: "A",
    title: "Video A",
    url: "https://www.youtube.com/watch?v=A",
    publishedAt: "2026-08-28T00:00:00+00:00",
  });

  assert.deepEqual(result.videos[1], {
    videoId: "B",
    title: "Video B",
    url: "https://www.youtube.com/watch?v=B",
    publishedAt: "2026-08-20T00:00:00+00:00",
  });
});

test("resolves channel metadata from a public YouTube channel page", async () => {
  const provider = new YouTubeSourceProvider({
    fetchImplementation: (async (input) => {
      const url = String(input);

      assert.match(url, /youtube\.com\/@OpenAI/);

      return response(
        200,
        `
        <html>
          <head>
            <meta itemprop="channelId" content="UCtest">
            <meta name="title" content="OpenAI">
            <meta name="description" content="Official OpenAI channel">
            <meta property="og:image" content="https://example.com/openai.jpg">
          </head>
        </html>
        `,
        "text/html",
      );
    }) as typeof fetch,
  });

  const result = await provider.getMetadata({
    platform: "youtube",
    type: "channel",
    url: "https://www.youtube.com/@OpenAI",
    externalId: "@OpenAI",
    channelLookup: {
      kind: "handle",
      value: "@OpenAI",
    },
  });

  assert.equal(result.status, "available");
  assert.ok(result.channel);

  assert.equal(result.channel.platform, "youtube");
  assert.equal(result.channel.channelId, "UCtest");
  assert.equal(result.channel.handle, "@OpenAI");
  assert.equal(result.channel.name, "OpenAI");
  assert.equal(result.channel.description, "Official OpenAI channel");
  assert.equal(result.channel.thumbnailUrl, "https://example.com/openai.jpg");
  assert.equal(result.channel.sourceUrl, "https://www.youtube.com/@OpenAI");
  assert.equal(result.channel.provider, "YouTube");
  assert.ok(result.channel.fetchedAt);

  assert.equal(result.metadata, null);
  assert.equal(result.message, null);
});

test("reports unavailable when channel metadata cannot be extracted", async () => {
  const provider = new YouTubeSourceProvider({
    fetchImplementation: (async () =>
      response(
        200,
        "<html><head><title>YouTube</title></head></html>",
        "text/html",
      )) as typeof fetch,
  });

  const result = await provider.getMetadata({
    platform: "youtube",
    type: "channel",
    url: "https://www.youtube.com/channel/UCtest",
    externalId: "UCtest",
    channelLookup: {
      kind: "channel-id",
      value: "UCtest",
    },
  });

  assert.equal(result.status, "unavailable");
  assert.equal(result.channel, null);
  assert.equal(result.metadata, null);
  assert.match(result.message ?? "", /channel metadata/i);
});

test("does not pretend a handle is a channel ID when using RSS only", async () => {
  let called = false;
  const provider = new YouTubeSourceProvider({
    fetchImplementation: (async () => {
      called = true;
      return response(200, feed);
    }) as typeof fetch,
  });

  const result = await provider.syncChannel(
    {
      platform: "youtube",
      type: "channel",
      url: "https://youtube.com/@OpenAI",
      externalId: "@OpenAI",
      channelLookup: { kind: "handle", value: "@OpenAI" },
    },
    null,
  );

  assert.equal(called, false);
  assert.equal(result.status, "needs-review");
  assert.match(result.message ?? "", /requires a channel ID/);
});

test("returns failed when the RSS request fails", async () => {
  const provider = new YouTubeSourceProvider({
    fetchImplementation: (async () =>
      response(503, "unavailable")) as typeof fetch,
  });

  const result = await provider.syncChannel(
    {
      platform: "youtube",
      type: "channel",
      url: "https://youtube.com/channel/UCtest",
      externalId: "UCtest",
      channelLookup: { kind: "channel-id", value: "UCtest" },
    },
    null,
  );

  assert.equal(result.status, "failed");
});

test("returns failed for malformed Atom XML", async () => {
  const provider = new YouTubeSourceProvider({
    fetchImplementation: (async () =>
      response(200, "<feed><entry>broken")) as typeof fetch,
  });

  const result = await provider.syncChannel(
    {
      platform: "youtube",
      type: "channel",
      url: "https://youtube.com/channel/UCtest",
      externalId: "UCtest",
      channelLookup: { kind: "channel-id", value: "UCtest" },
    },
    null,
  );

  assert.equal(result.status, "failed");
});

test("returns completed with an explicit message for an empty feed", async () => {
  const provider = new YouTubeSourceProvider({
    fetchImplementation: (async () =>
      response(
        200,
        '<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015"></feed>',
      )) as typeof fetch,
  });

  const result = await provider.syncChannel(
    {
      platform: "youtube",
      type: "channel",
      url: "https://youtube.com/channel/UCtest",
      externalId: "UCtest",
      channelLookup: { kind: "channel-id", value: "UCtest" },
    },
    null,
  );

  assert.equal(result.status, "completed");
  assert.deepEqual(result.videos, []);
  assert.match(result.message ?? "", /no video entries/i);
});

test("loads and groups a public YouTube transcript with timestamps", async () => {
  const provider = new YouTubeSourceProvider({
    fetchImplementation: (async (input) => {
      const url = String(input);

      if (url.includes("/watch?")) {
        return response(
          200,
          `<script>var ytInitialPlayerResponse = {"captions":{"playerCaptionsTracklistRenderer":{"captionTracks":[{"baseUrl":"https://www.youtube.com/api/timedtext?v=AAA","languageCode":"en"}]}}};</script>`,
          "text/html",
        );
      }

      assert.match(url, /youtube\.com\/api\/timedtext/);
      assert.match(url, /fmt=json3/);
      return response(
        200,
        {
          events: [
            { tStartMs: 1000, dDurationMs: 1500, segs: [{ utf8: "Hello " }] },
            { tStartMs: 2500, dDurationMs: 2000, segs: [{ utf8: "world." }] },
          ],
        },
        "application/json",
      );
    }) as typeof fetch,
  });

  const result = await provider.getTranscript("AAA");

  assert.equal(result.status, "available");
  if (result.status !== "available") return;
  assert.equal(result.language, "en");
  assert.equal(result.provider, "youtube-public-captions");
  assert.deepEqual(result.segments, [
    {
      text: "Hello world.",
      startSeconds: 1,
      endSeconds: 4.5,
    },
  ]);
});

test("tries a second public caption track when the preferred track is empty", async () => {
  const requests: Array<{ url: string; redirect?: RequestRedirect }> = [];
  const tracks = [
    { baseUrl: "https://captions.example/api/timedtext", languageCode: "es" },
    {
      baseUrl: "https://www.youtube.com/api/timedtext?lang=en",
      languageCode: "en",
    },
    {
      baseUrl: "https://www.youtube.com/api/timedtext?lang=fr",
      languageCode: "fr",
      kind: "asr",
    },
  ];
  const provider = new YouTubeSourceProvider({
    fetchImplementation: async (input, init) => {
      const url = new URL(String(input));
      requests.push({ url: url.href, redirect: init?.redirect });

      if (url.pathname === "/watch") {
        return response(
          200,
          JSON.stringify({ captionTracks: tracks }),
          "text/html",
        );
      }
      if (url.searchParams.get("lang") === "en") return new Response("");

      return response(
        200,
        {
          events: [{ tStartMs: 2_000, segs: [{ utf8: "Bonjour." }] }],
        },
        "application/json",
      );
    },
  });

  const result = await provider.getTranscript("AAA");

  assert.deepEqual(requests, [
    { url: "https://www.youtube.com/watch?v=AAA", redirect: "error" },
    {
      url: "https://www.youtube.com/api/timedtext?lang=en&fmt=json3",
      redirect: "error",
    },
    {
      url: "https://www.youtube.com/api/timedtext?lang=fr&fmt=json3",
      redirect: "error",
    },
  ]);
  assert.equal(result.status, "available");
  assert.equal(result.language, "fr");
  assert.deepEqual(result.segments, [
    { text: "Bonjour.", startSeconds: 2, endSeconds: null },
  ]);
});

test("reports an unavailable transcript when a video exposes no caption tracks", async () => {
  const provider = new YouTubeSourceProvider({
    fetchImplementation: (async () =>
      response(200, "<html>No captions</html>", "text/html")) as typeof fetch,
  });

  const result = await provider.getTranscript("NO-CAPTIONS");

  assert.equal(result.status, "unavailable");
  assert.match(result.message, /no public transcript/i);
});

for (const playerStatus of [200, 429]) {
  test(`manual review fetches captions with Transcript Plus and falls back on player HTTP ${playerStatus}`, async () => {
    const requests: string[] = [];
    const captionUrl = "https://www.youtube.com/api/timedtext?v=jNQXAC9IVRw";
    const captionTracks = [{ baseUrl: captionUrl, languageCode: "en" }];
    const provider = new YouTubeSourceProvider({
      apiKey: "",
      fetchImplementation: async (input, init) => {
        const url = new URL(String(input));
        assert.equal(init?.redirect, "error");
        requests.push(url.pathname);
        switch (url.pathname) {
          case "/watch":
            return response(200, JSON.stringify({ INNERTUBE_API_KEY: "fixture", captionTracks }));
          case "/youtubei/v1/player":
            assert.equal(init?.method, "POST");
            return response(playerStatus, { captions: { playerCaptionsTracklistRenderer: { captionTracks } } });
          case "/api/timedtext":
            return url.searchParams.has("fmt")
              ? response(200, { events: [{ tStartMs: 3500, dDurationMs: 2000, segs: [{ utf8: "Caption text." }] }] })
              : response(200, '<transcript><text start="3.5" dur="2">Caption text.</text></transcript>');
          default:
            assert.fail(`Unexpected request ${url.pathname}`);
        }
      },
    });

    const result = await provider.getTranscript("jNQXAC9IVRw", "manual-review");
    assert.equal(result.status, "available");
    assert.equal(result.language, "en");
    assert.equal(result.provider, playerStatus === 200 ? "youtube-transcript-plus" : "youtube-public-captions");
    assert.deepEqual(result.segments, [{ text: "Caption text.", startSeconds: 3.5, endSeconds: 5.5 }]);
    assert.deepEqual(requests, playerStatus === 200
      ? ["/watch", "/youtubei/v1/player", "/api/timedtext"]
      : ["/watch", "/youtubei/v1/player", "/watch", "/api/timedtext"]);
  });
}

import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { findAskEvidence } from "./knowledge-search.service";
import { VideoProcessingService } from "./video-processing.service";
import { YouTubeSyncStore } from "./youtube-sync.store";

test("grounds follow-ups in current evidence from the previous turn and respects the selected scope", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "lens-follow-up-"));
  const store = new YouTubeSyncStore(join(directory, "library.sqlite"));
  t.after(async () => { await store.close(); await rm(directory, { recursive: true, force: true }); });

  async function approve(key: string, title: string, text: string) {
    await store.upsertSourceAccount({
      sourceKey: key, platform: "youtube", sourceType: "channel", externalId: key, handle: null,
      url: `https://www.youtube.com/@${key}`, status: "active", displayName: title,
      lastCheckedAt: null, lastSuccessfulSyncAt: null,
    });
    await store.saveSourceVideo(key, {
      videoId: key, title, url: `https://www.youtube.com/watch?v=${key}`,
      publishedAt: "2026-12-20", status: "needs-review",
    });
    const processor = new VideoProcessingService(store, { async process() {
      return { provider: "test", processorVersion: "1", contentHash: text,
        claims: text.split("\n").map((statement, index) => ({
          text: statement, startSeconds: index * 12, endSeconds: (index + 1) * 12, context: "",
        })) };
    } });
    assert.equal((await processor.process(key, key)).status, "processed");
  }

  await approve("car", "Car care", "Keep the electric car battery partly charged.\nIn winter, park in a sheltered garage.");
  await approve("garden", "Gardening", "Winter soil and fertiliser need different handling.");
  const index = store.getKnowledgeIndex();
  const keys = ["car", "garden"];
  const firstQuestion = "How should I store an electric car battery?";
  const initial = findAskEvidence(index, "electric car battery", keys).retrieval;
  assert.equal(initial.outcome, "matches");
  const previous = {
    id: 12, question: firstQuestion, answer: {
      kind: "local-knowledge-v1", categories: [], sourceKeys: keys,
      passageIds: initial.passages.map(({ id }) => id), outcome: initial.outcome, indexing: false,
    },
  };

  const winter = findAskEvidence(index, "What about winter?", keys, previous);
  assert.equal(winter.retrieval.outcome, "matches");
  assert.deepEqual(winter.retrieval.passages.map(({ title, startSeconds }) => [title, startSeconds]), [["Car care", 12]]);
  assert.deepEqual(winter.context, { turnId: 12, question: firstQuestion });
  const pronoun = findAskEvidence(index, "How does it work in winter?", keys, previous);
  assert.deepEqual(pronoun.retrieval.passages, winter.retrieval.passages);
  assert.deepEqual(findAskEvidence(index, "Can you explain that?", keys, previous).retrieval.passages, initial.passages);

  const missing = findAskEvidence(index, "What about fertiliser?", keys, previous);
  assert.equal(missing.retrieval.outcome, "related");
  assert.deepEqual(missing.retrieval.passages, initial.passages);
  const standalone = findAskEvidence(index, "winter soil", keys, previous);
  assert.equal(standalone.context, undefined);
  assert.deepEqual(standalone.retrieval.passages.map(({ title }) => title), ["Gardening"]);

  assert.equal(findAskEvidence(index, "Why?", keys).retrieval.outcome, "needs-context");
  assert.equal(findAskEvidence(index, "What about winter?", ["garden"], previous).retrieval.outcome, "needs-context");
  await store.updateVideoStatus("car", "car", "skipped");
  const skipped = findAskEvidence(index, "What about winter?", keys, previous);
  assert.equal(skipped.retrieval.outcome, "needs-context");
  assert.deepEqual(skipped.retrieval.passages, []);
});

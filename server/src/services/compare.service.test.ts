import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { compareSources } from "./compare.service";
import { VideoProcessingService } from "./video-processing.service";
import { YouTubeSyncStore } from "./youtube-sync.store";

test("compares selected approved transcripts, preserves provenance, and skips stale evidence", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "lens-compare-"));
  const store = new YouTubeSyncStore(join(directory, "library.sqlite"));
  t.after(async () => { await store.close(); await rm(directory, { recursive: true, force: true }); });
  const keys = ["workshop", "owner", "empty", "garden", "unselected"];
  for (const key of keys) {
    await store.upsertSourceAccount({
      sourceKey: key, platform: "youtube", sourceType: "channel", externalId: key, handle: null,
      url: `https://www.youtube.com/@${key}`, status: "active", displayName: key,
      lastCheckedAt: null, lastSuccessfulSyncAt: null,
    });
  }

  const video = (videoId: string) => ({
    videoId, title: videoId, url: `https://www.youtube.com/watch?v=${videoId}`,
    publishedAt: "2026-12-20", status: "needs-review" as const,
  });
  async function approve(sourceKey: string, videoId: string, text: string) {
    const processor = new VideoProcessingService(store, { async process() {
      return { provider: "test", processorVersion: "1", contentHash: text,
        claims: [{ text, startSeconds: 12, endSeconds: 24, context: "" }] };
    } });
    const result = await processor.process(videoId, sourceKey);
    assert.equal(result.status, "processed");
    return result.versionId;
  }

  await store.saveSourceVideo("workshop", video("charging"));
  await store.saveSourceVideo("owner", video("charging"));
  await approve("workshop", "charging", "The old recommendation says to run electric car batteries to empty.");
  const currentVersion = await approve("workshop", "charging", "Keep the electric car battery within its recommended charging range.");
  await store.saveSourceVideo("owner", video("storage"));
  await approve("owner", "storage", "An electric car battery can lose charge slowly in storage.");
  await store.saveSourceVideo("workshop", video("skipped"));
  await approve("workshop", "skipped", "Discard this electric car battery advice.");
  await store.updateVideoStatus("skipped", "workshop", "skipped");
  await store.saveSourceVideo("empty", video("draft"));
  await store.saveSourceVideo("garden", video("soil"));
  await approve("garden", "soil", "Add organic matter to improve clay soil.");
  await store.saveSourceVideo("unselected", video("outside"));
  await approve("unselected", "outside", "This other electric car battery tip comes from a source outside the selection.");

  const accounts = await store.listSourceAccounts();
  const selected = accounts.filter(({ sourceKey }) => sourceKey !== "unselected");
  const selectedKeys = selected.map(({ sourceKey }) => sourceKey);
  const question = "What should I know about electric car batteries?";
  const result = compareSources(question, selected, store.compareVideos(selectedKeys));
  assert.deepEqual(result.highlights.map(({ title }) => title).sort(), ["charging", "storage"]);
  const charging = result.highlights.find(({ title }) => title === "charging")!;
  assert.deepEqual([...charging.sourceKeys].sort(), ["owner", "workshop"]);
  assert.equal(charging.versionId, currentVersion);
  assert.deepEqual([charging.startSeconds, charging.endSeconds], [12, 24]);
  const owner = result.sources.find(({ sourceKey }) => sourceKey === "owner")!;
  assert.deepEqual(owner.passages.map(({ title }) => title).sort(), ["charging", "storage"]);
  assert.equal(result.sources.find(({ sourceKey }) => sourceKey === "empty")?.hasApprovedTranscript, false);
  assert.equal(result.sources.find(({ sourceKey }) => sourceKey === "garden")?.hasApprovedTranscript, true);
  assert.deepEqual(result.sources.find(({ sourceKey }) => sourceKey === "garden")?.passages, []);

  const all = compareSources(question, accounts, store.compareVideos(keys));
  assert.equal(all.sources.find(({ sourceKey }) => sourceKey === "unselected")?.passages[0].title, "outside");
});

test("keeps overlapping source categories across reopen and cascades memberships on deletion", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "lens-categories-"));
  const store = new YouTubeSyncStore(join(directory, "library.sqlite"));
  t.after(async () => { await store.close(); await rm(directory, { recursive: true, force: true }); });
  await store.upsertSource({
    sourceId: "shared", channelId: "shared", channelUrl: "https://www.youtube.com/@shared",
    handle: null, lastCheckedAt: null, lastSuccessfulSyncAt: null,
  });
  assert.equal(store.createSourceCategory("Health"), true);
  assert.equal(store.createSourceCategory("Relationships"), true);
  assert.equal(store.createSourceCategory("health"), false);
  const [health, relationships] = store.listSourceCategories();
  assert.equal(store.setSourceCategories("shared", [health.id, relationships.id, health.id]), "updated");
  assert.equal(store.setSourceCategories("shared", [999]), "missing-category");
  assert.equal(store.renameSourceCategory(relationships.id, "HEALTH"), "duplicate");
  assert.equal(store.renameSourceCategory(relationships.id, "Family"), "updated");
  await store.close();

  assert.deepEqual(store.listSourceCategories(), [
    { id: relationships.id, name: "Family", sourceKeys: ["shared"] },
    { id: health.id, name: "Health", sourceKeys: ["shared"] },
  ]);
  assert.equal(store.deleteSourceCategory(health.id), true);
  assert.ok(await store.getSourceAccount("shared"));
  await store.deleteSource("shared");
  assert.deepEqual(store.listSourceCategories(), [{ id: relationships.id, name: "Family", sourceKeys: [] }]);
});

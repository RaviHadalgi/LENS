import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { compareSources } from "./compare.service";
import { LifeDimensionStore } from "./life-dimension.store";
import { SourceCategoryService } from "./source-category.service";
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

  const index = store.getKnowledgeIndex();
  const indexed = index.search("electric car batteries", selectedKeys);
  assert.equal(indexed.outcome, "matches");
  assert.deepEqual(indexed.passages.map(({ title }) => title).sort(), ["charging", "storage"]);
  const indexedCharging = indexed.passages.find(({ title }) => title === "charging")!;
  assert.deepEqual([...indexedCharging.sourceKeys].sort(), ["owner", "workshop"]);
  assert.deepEqual([indexedCharging.startSeconds, indexedCharging.endSeconds], [12, 24]);
  assert.deepEqual(index.restore(selectedKeys, [indexedCharging.id]).passages, [indexedCharging]);
  assert.deepEqual(index.restore(["unselected"], [indexedCharging.id]).passages, []);
  assert.equal(index.search("battery geothermal", selectedKeys).outcome, "related");
  assert.equal(index.search('"OR" * geothermal', selectedKeys).outcome, "no-match");
  assert.equal(index.search("battery", ["empty"]).outcome, "no-transcripts");
  await store.deleteVideoTranscript("charging", "workshop");
  assert.deepEqual(index.restore(selectedKeys, [indexedCharging.id]).passages, []);
  assert.deepEqual(index.search("battery", selectedKeys).passages.map(({ title }) => title), ["storage"]);
});

test("shares Life dimensions with source categories and migrates existing memberships", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "lens-categories-"));
  const libraryPath = join(directory, "library.sqlite");
  const library = new YouTubeSyncStore(libraryPath);
  const life = new LifeDimensionStore(join(directory, "life.sqlite"));
  const categories = new SourceCategoryService(life, library);
  t.after(async () => {
    await library.close();
    life.close();
    await rm(directory, { recursive: true, force: true });
  });
  await library.upsertSource({
    sourceId: "shared", channelId: "shared", channelUrl: "https://www.youtube.com/@shared",
    handle: null, lastCheckedAt: null, lastSuccessfulSyncAt: null,
  });
  const old = new DatabaseSync(libraryPath);
  old.exec(`
    INSERT INTO source_categories (id, name, name_key) VALUES (41, 'physical health', 'physical health'), (42, 'Cars', 'cars');
    INSERT INTO source_category_memberships (source_key, category_id) VALUES ('shared', 41), ('shared', 42);
  `);
  old.close();

  const health = life.list().find((dimension) => dimension.name === "Physical health")!;
  const list = categories.list();
  const cars = list.find((category) => category.name === "Cars")!;
  assert.equal(life.list().filter((dimension) => dimension.name.toLowerCase() === "physical health").length, 1);
  assert.deepEqual(list.find(({ id }) => id === health.id)?.sourceKeys, ["shared"]);
  assert.deepEqual(cars.sourceKeys, ["shared"]);
  assert.deepEqual([...categories.legacyIds()], [[41, health.id], [42, cars.id]]);

  const family = life.create({ name: "Family activities", color: "#123456" }, "test-family");
  assert.equal(categories.create("family activities"), false);
  assert.equal(categories.setMemberships("shared", [health.id, cars.id, family.id, family.id]), "updated");
  assert.equal(categories.setMemberships("shared", [999]), "missing-category");
  assert.equal(categories.rename(cars.id, "Electric cars"), "updated");
  assert.equal(life.list().find(({ id }) => id === cars.id)?.name, "Electric cars");
  life.update(family.id, { name: "Family projects", color: "#123456", description: "Read together." });
  assert.deepEqual(categories.list().find(({ id }) => id === family.id), {
    id: family.id, name: "Family projects", sourceKeys: ["shared"],
  });
  assert.equal(categories.rename(family.id, "Family time"), "updated");
  assert.equal(life.list().find(({ id }) => id === family.id)?.description, "Read together.");
  assert.equal(categories.create("Cooking"), true);
  assert.ok(life.list().some((dimension) => dimension.name === "Cooking"));
  assert.equal(life.reorder([family.id, ...life.list().map(({ id }) => id).filter((id) => id !== family.id)]).applied, true);
  assert.equal(categories.list()[0].id, family.id);

  await library.close();
  life.close();
  assert.deepEqual(categories.list().find(({ id }) => id === cars.id)?.sourceKeys, ["shared"]);
  assert.equal(categories.delete(cars.id), true);
  assert.equal(categories.legacyIds().get(42), cars.id);
  assert.ok(!life.list().some(({ id }) => id === cars.id));
  assert.ok(!library.listSourceDimensionMemberships().has(cars.id));
  assert.ok(await library.getSourceAccount("shared"));
  await library.deleteSource("shared");
  assert.equal(library.listSourceDimensionMemberships().size, 0);
});

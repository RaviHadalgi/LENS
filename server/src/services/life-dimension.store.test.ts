import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test, { type TestContext } from "node:test";

import { LifeDimensionStore } from "./life-dimension.store";

async function fixture(t: TestContext): Promise<LifeDimensionStore> {
  const directory = await mkdtemp(join(tmpdir(), "lens-life-"));
  const store = new LifeDimensionStore(join(directory, "life.sqlite"));
  t.after(async () => { store.close(); await rm(directory, { recursive: true, force: true }); });
  return store;
}

test("seeds the reference dimensions and keeps changes and creation retries across reopen", async t => {
  const store = await fixture(t);
  const dimensions = store.list();
  assert.deepEqual(dimensions.map(({ name }) => name), [
    "Personal growth", "Physical health", "Mental & emotional health", "Career & professional growth",
    "Financial well-being", "Romantic relationships", "Family", "Friendships & social life",
    "Intellectual growth", "Spirituality & inner peace", "Adventure & experiences", "Creativity & hobbies",
    "Contribution & community", "Living environment", "Life management & independence",
  ]);
  const personalGrowth = dimensions[0];
  const edited = store.update(personalGrowth.id, { name: "Learning", color: "#000000" });
  assert.equal(edited?.id, personalGrowth.id);
  assert.equal(edited?.createdAt, personalGrowth.createdAt);
  assert.equal(edited?.color, "#000000");
  store.delete(dimensions[1].id);
  const requestId = "7d081937-eba2-46b5-8273-a0aa6f844448";
  const newDimension = { name: "Music", color: "#d158a4" };
  const added = store.create(newDimension, requestId);
  store.close();

  assert.equal(store.create(newDimension, requestId).id, added.id);
  assert.equal(store.list().length, 15);
  assert.equal(store.list()[0].name, "Learning");
  assert.equal(store.list()[0].id, personalGrowth.id);
  assert.equal(store.list().at(-1)?.name, "Music");
  assert.equal(store.update(dimensions[1].id, newDimension), null);
});

test("retains an intentionally empty list after all defaults are removed", async t => {
  const store = await fixture(t);
  const defaults = store.list();
  for (const { id } of defaults) assert.equal(store.delete(id), true);
  store.close();

  assert.deepEqual(store.list(), []);
  assert.equal(store.delete(defaults[0].id), false);
  const added = store.create(
    { name: defaults[0].name, color: "#abcdef" },
    "68329ad5-e76b-4ed4-b2d3-9b22db2358cf",
  );
  assert.ok(added.id > defaults.at(-1)!.id);
  assert.equal(store.list().length, 1);
});

test("migrates existing dimensions in ID order without reseeding or replacing IDs", async t => {
  const directory = await mkdtemp(join(tmpdir(), "lens-life-v1-"));
  const path = join(directory, "life.sqlite");
  const store = new LifeDimensionStore(path);
  t.after(async () => { store.close(); await rm(directory, { recursive: true, force: true }); });
  const oldDb = new DatabaseSync(path);
  oldDb.exec(`
    CREATE TABLE life_dimensions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      color TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      request_id TEXT UNIQUE
    ) STRICT;
    INSERT INTO life_dimensions (id, name, color, created_at, updated_at) VALUES
      (14, 'Home', '#000000', '2026-12-22', '2026-12-22'),
      (6, 'Health', '#ffffff', '2026-12-22', '2026-12-22');
    PRAGMA user_version = 1;
  `);
  oldDb.close();

  assert.deepEqual(store.list().map(({ id, name }) => [id, name]), [[6, "Health"], [14, "Home"]]);
  assert.equal(store.reorder([14, 6]).applied, true);
  store.close();
  assert.deepEqual(store.list().map(({ id }) => id), [14, 6]);
});

test("keeps priority through edits, retries, and membership changes", async t => {
  const store = await fixture(t);
  const requestId = "d9ceb12f-c9c8-4a22-9ec1-74a7138a450c";
  const music = { name: "Music", color: "#aaffbb" };
  const added = store.create(music, requestId);
  const order = store.list().map(({ id }) => id).reverse();
  assert.equal(store.reorder(order).applied, true);
  assert.equal(store.reorder([...order.slice(1), order[1]]).applied, false);
  assert.equal(store.reorder([999, ...order.slice(1)]).applied, false);
  assert.equal(store.reorder(order.slice(1)).applied, false);
  const edited = store.update(added.id, { ...music, name: "Music practice" });
  assert.equal(edited?.id, added.id);
  assert.equal(store.create(music, requestId).id, added.id);
  store.close();
  assert.deepEqual(store.list().map(({ id }) => id), order);
  assert.equal(store.list()[0].name, "Music practice");

  const latest = store.create({ name: "Travel", color: "#abcdef" }, "81857cc5-be25-44cf-92bb-db13f9cc1e7f");
  assert.equal(store.delete(order[1]), true);
  const expected = [...order.filter((id) => id !== order[1]), latest.id];
  const stale = store.reorder(order);
  assert.equal(stale.applied, false);
  assert.deepEqual(stale.dimensions.map(({ id }) => id), expected);
  assert.deepEqual(store.list().map(({ id }) => id), expected);
});

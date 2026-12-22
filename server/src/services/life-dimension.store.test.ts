import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

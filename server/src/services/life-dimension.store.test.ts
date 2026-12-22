import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test, { type TestContext } from "node:test";

import { LifeDimensionStore } from "./life-dimension.store";
import { recommendLifeActivities } from "./life-recommendations.service";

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
  assert.ok(dimensions.every(({ description }) => description.length > 0));
  const description = "Build a practice.\nReflect each month.";
  assert.equal(store.update(personalGrowth.id, {
    name: personalGrowth.name, color: personalGrowth.color, description,
  })?.description, description);
  const edited = store.update(personalGrowth.id, { name: "Learning", color: "#000000" });
  assert.equal(edited?.id, personalGrowth.id);
  assert.equal(edited?.createdAt, personalGrowth.createdAt);
  assert.equal(edited?.color, "#000000");
  assert.equal(edited?.description, description);
  store.delete(dimensions[1].id);
  const requestId = "7d081937-eba2-46b5-8273-a0aa6f844448";
  const newDimension = { name: "Music", color: "#d158a4" };
  const added = store.create(newDimension, requestId);
  store.close();

  assert.equal(store.create(newDimension, requestId).id, added.id);
  assert.equal(store.list().length, 15);
  assert.equal(store.list()[0].name, "Learning");
  assert.equal(store.list()[0].id, personalGrowth.id);
  assert.equal(store.list()[0].description, description);
  assert.equal(store.list().at(-1)?.name, "Music");
  assert.equal(store.list().at(-1)?.description, "");
  assert.equal(store.update(personalGrowth.id, { name: "Learning", color: "#000000", description: "" })?.description, "");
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
  assert.ok(store.list().every(({ description }) => description === ""));
  assert.equal(store.reorder([14, 6]).applied, true);
  store.close();
  assert.deepEqual(store.list().map(({ id }) => id), [14, 6]);
  assert.deepEqual(store.listGoals(14), []);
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

test("keeps custom goals and priority scoped to stable dimension IDs", async t => {
  const store = await fixture(t);
  const [personal, health] = store.list();
  const requestId = "799ed107-25fb-470b-9691-8153602078b0";
  const habit = {
    title: "Meditation", type: "Personal practice", frequency: "On work mornings",
    description: "Meditate for 10 minutes.\nWrite down one thought.",
  };
  const routine = { title: "Walk", type: "Routine", frequency: "Weekly", description: "" };
  const first = store.createGoal(personal.id, habit, requestId)!;
  const other = store.createGoal(health.id, routine, requestId)!;
  const second = store.createGoal(personal.id, routine, "27cc7e33-6a59-41f0-a8b9-15108f18697f")!;
  assert.equal(first.dimensionId, personal.id);
  assert.equal(other.dimensionId, health.id);
  assert.notEqual(first.id, other.id);
  assert.equal(store.createGoal(999, habit, requestId), null);
  assert.equal(store.updateGoal(health.id, first.id, habit), null);
  assert.equal(store.deleteGoal(health.id, first.id), false);
  assert.equal(store.reorderGoals(personal.id, [first.id, other.id])?.applied, false);
  assert.equal(store.reorderGoals(personal.id, [second.id, second.id])?.applied, false);
  assert.equal(store.reorderGoals(personal.id, [first.id])?.applied, false);
  assert.deepEqual(store.listGoals(personal.id)?.map(({ id }) => id), [first.id, second.id]);
  assert.equal(store.reorderGoals(personal.id, [second.id, first.id])?.applied, true);
  store.update(personal.id, { name: "Growth", color: personal.color });
  const updated = store.updateGoal(personal.id, first.id, { ...habit, frequency: "Every other workday" });
  assert.equal(updated?.id, first.id);
  assert.equal(updated?.dimensionId, personal.id);
  store.close();

  assert.equal(store.createGoal(personal.id, habit, requestId)?.frequency, "Every other workday");
  assert.deepEqual(store.listGoals(personal.id)?.map(({ id }) => id), [second.id, first.id]);
  assert.equal(store.listGoals(personal.id)?.[1].description, habit.description);
  assert.deepEqual(store.listGoals(health.id)?.map(({ id }) => id), [other.id]);
  assert.ok(store.deleteGoal(personal.id, second.id));
  assert.deepEqual(store.listGoals(personal.id)?.map(({ id }) => id), [first.id]);
  assert.ok(store.delete(personal.id));
  assert.equal(store.listGoals(personal.id), null);
  assert.equal(store.updateGoal(personal.id, first.id, habit), null);
  assert.equal(store.deleteGoal(personal.id, first.id), false);
  assert.deepEqual(store.listGoals(health.id)?.map(({ id }) => id), [other.id]);
});

test("keeps historical check-in ratings by stable ID after edits, deletion, and retries", async t => {
  const store = await fixture(t);
  const [growth, health] = store.list();
  const requestId = "7d081937-eba2-46b5-8273-a0aa6f844448";
  const input = {
    answers: ["I want to make time for learning.", "", "", "", "", "", "", ""],
    sourceKeys: ["youtube:channel-id:learning"],
    ratings: [{ dimensionId: health.id, current: 4, desired: 6 }, { dimensionId: growth.id, current: 0, desired: 8 }],
  };
  const first = store.saveCheckIn(input, requestId)!;
  assert.deepEqual(first.ratings.map(({ dimensionId, current }) => [dimensionId, current]), [[growth.id, 0], [health.id, 4]]);
  store.update(growth.id, { name: "Learning", color: growth.color });
  store.delete(health.id);
  store.close();
  assert.equal(store.saveCheckIn(input, "1c6ad168-9809-497f-b117-df61386b233e"), null);
  assert.equal(store.saveCheckIn({ ...input, ratings: [input.ratings[1], input.ratings[1]] },
    "ec31f9c5-b652-49c8-9dfc-651d8e1c1403"), null);
  assert.deepEqual(store.saveCheckIn(input, requestId), first);
  const second = store.saveCheckIn({ ...input, ratings: [{ ...input.ratings[1], current: 2 }] },
    "b1d2a21b-05e0-4207-b0ce-50f0513b8baf")!;
  assert.equal(first.ratings[0].name, "Personal growth");
  assert.equal(second.ratings[0].name, "Learning");
  assert.deepEqual(store.listCheckIns(), [second, first]);
  assert.deepEqual(store.getCheckIn(first.id), first);
});

test("ranks gaps and recommends a saved goal with relevant transcript evidence", async t => {
  const store = await fixture(t);
  const [growth, health, mental] = store.list();
  const goal = store.createGoal(health.id, {
    title: "Practice swimming", type: "Routine", frequency: "Weekly", description: "",
  }, "7d081937-eba2-46b5-8273-a0aa6f844448")!;
  const checkIn = store.saveCheckIn({
    answers: ["", "", "", "I can practice swimming in shallow water.", "", "", "", ""],
    sourceKeys: ["youtube:channel-id:fitness"],
    ratings: [
      { dimensionId: growth.id, current: 5, desired: 7 },
      { dimensionId: health.id, current: 1, desired: 7 },
      { dimensionId: mental.id, current: 8, desired: 7 },
    ],
  }, "1c6ad168-9809-497f-b117-df61386b233e")!;
  const statement = (text: string) => ({ text, context: "", startSeconds: 12, endSeconds: 16 });
  const swimming = "Practice swimming in shallow water before moving to deeper water.";
  const recommendations = recommendLifeActivities(checkIn, new Map([[health.id, [goal]]]), [
    {
      videoId: "unrelated", title: "Physical health", url: "https://www.youtube.com/watch?v=unrelated",
      currentVersionId: 4, sourceName: "Fitness", sourceStatements: [statement("Welcome back to the channel.")],
    },
    {
      videoId: "swimming", title: "Swimming practice", url: "https://www.youtube.com/watch?v=swimming",
      currentVersionId: 6, sourceName: "Fitness", sourceStatements: [statement(swimming)],
    },
  ]);
  assert.deepEqual(recommendations.map(({ dimensionId }) => dimensionId), [health.id, growth.id]);
  assert.match(recommendations[0].action, /Practice swimming/);
  assert.equal(recommendations[0].frequency, "Weekly");
  assert.equal(recommendations[0].evidence?.excerpt, swimming);
  assert.equal(recommendations[0].evidence?.versionId, 6);
  assert.equal(recommendations[0].evidence?.startSeconds, 12);
  assert.equal(recommendations[1].evidence, null);
});

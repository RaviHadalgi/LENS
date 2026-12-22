import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test, { type TestContext } from "node:test";
import { createDataBackup, restoreDataBackup } from "./data-backup.service";
import { databaseNames } from "./database-paths";

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "lens-backup-test-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  const source = join(root, "data");
  const destination = join(root, "drive");
  await Promise.all([mkdir(source), mkdir(destination)]);
  return { source, destination, output: join(root, "recovered"), key: Buffer.alloc(32, 1) };
}

function openDatabase(source: string, name: string, value: string): DatabaseSync {
  const db = new DatabaseSync(join(source, name));
  db.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; CREATE TABLE saved (value TEXT)");
  db.prepare("INSERT INTO saved VALUES (?)").run(value);
  return db;
}

test("backs up all LENS databases including committed WAL data and excludes local secrets", async (t) => {
  const { source, destination, output, key } = await fixture(t);
  const values = Object.values(databaseNames);
  const databases = values.map((name) => openDatabase(source, name, "Private content for " + name));
  t.after(() => { for (const database of databases) database.close(); });
  await writeFile(join(source, ".env"), "YOUTUBE_API_KEY=test-only-value");
  const folder = (await createDataBackup(destination, key, source))!;
  assert.deepEqual((await readdir(folder)).sort(), ["manifest.json", ...values.map((name) => name + ".enc")].sort());
  for (const name of values) {
    const encrypted = await readFile(join(folder, name + ".enc"));
    assert.equal(encrypted.includes("Private content"), false);
  }
  databases[0].exec("UPDATE saved SET value = 'Changed after backup'");
  await restoreDataBackup(folder, key, output);
  for (const name of values) {
    const database = new DatabaseSync(join(output, name), { readOnly: true });
    try {
      assert.equal(database.prepare("SELECT value FROM saved").get()?.value, "Private content for " + name);
    } finally {
      database.close();
    }
  }
  await assert.rejects(restoreDataBackup(folder, key, output), /destination already exists/);
});

test("preserves current data and publishes no restore for a wrong key or damaged backup", async (t) => {
  const { source, destination, output, key } = await fixture(t);
  openDatabase(source, databaseNames.life, "Life entry").close();
  const folder = (await createDataBackup(destination, key, source))!;
  await assert.rejects(restoreDataBackup(folder, Buffer.alloc(32, 2), output), /authenticated/);
  await assert.rejects(readdir(output), { code: "ENOENT" });
  const file = join(folder, databaseNames.life + ".enc");
  const encrypted = await readFile(file);
  encrypted[20] ^= 1;
  await writeFile(file, encrypted);
  await assert.rejects(restoreDataBackup(folder, key, output), /authenticated/);
  await assert.rejects(readdir(output), { code: "ENOENT" });
  const database = new DatabaseSync(join(source, databaseNames.life), { readOnly: true });
  try {
    assert.equal(database.prepare("SELECT value FROM saved").get()?.value, "Life entry");
  } finally {
    database.close();
  }
});

test("skips empty installs and rejects a destination inside live data", async (t) => {
  const { source, destination, key } = await fixture(t);
  assert.equal(await createDataBackup(destination, key, source), null);
  assert.deepEqual(await readdir(destination), []);
  await assert.rejects(createDataBackup(source, key, source), /outside the live LENS data directory/);
});

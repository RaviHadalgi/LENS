import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

import type { LifeDimension, LifeDimensionInput } from "../models/life.model";

const DEFAULT_PATH = resolve(process.cwd(), "data/lens-life.sqlite");
const columns = "id, name, color, created_at AS createdAt, updated_at AS updatedAt";

const starterDimensions = [
  ["Personal growth", "#5483BF"],
  ["Physical health", "#7499C6"],
  ["Mental & emotional health", "#41968D"],
  ["Career & professional growth", "#6AB0A1"],
  ["Financial well-being", "#86AC68"],
  ["Romantic relationships", "#A2B976"],
  ["Family", "#C7AC60"],
  ["Friendships & social life", "#D1A26E"],
  ["Intellectual growth", "#D28D6E"],
  ["Spirituality & inner peace", "#C77C88"],
  ["Adventure & experiences", "#B382B5"],
  ["Creativity & hobbies", "#9789BE"],
  ["Contribution & community", "#7987BC"],
  ["Living environment", "#668CA6"],
  ["Life management & independence", "#5797B0"],
] as const;

export class LifeDimensionStore {
  private db: DatabaseSync | null = null;

  constructor(private readonly filePath = DEFAULT_PATH) {}

  list(): LifeDimension[] {
    return this.database().prepare(
      `SELECT ${columns} FROM life_dimensions ORDER BY position, id`,
    ).all() as unknown as LifeDimension[];
  }

  create(dimension: LifeDimensionInput, requestId: string): LifeDimension {
    const now = new Date().toISOString();
    return this.database().prepare(
      `INSERT INTO life_dimensions (name, color, created_at, updated_at, request_id, position)
       VALUES (?, ?, ?, ?, ?, (SELECT COALESCE(MAX(position), 0) + 1 FROM life_dimensions))
       ON CONFLICT(request_id) DO UPDATE SET request_id = excluded.request_id
       RETURNING ${columns}`,
    ).get(dimension.name, dimension.color, now, now, requestId) as unknown as LifeDimension;
  }

  update(id: number, dimension: LifeDimensionInput): LifeDimension | null {
    const row = this.database().prepare(
      `UPDATE life_dimensions SET name = ?, color = ?, updated_at = ?
       WHERE id = ? RETURNING ${columns}`,
    ).get(dimension.name, dimension.color, new Date().toISOString(), id);
    return row ? row as unknown as LifeDimension : null;
  }

  delete(id: number): boolean {
    return this.database().prepare("DELETE FROM life_dimensions WHERE id = ?").run(id).changes === 1;
  }

  reorder(ids: readonly number[]): { dimensions: LifeDimension[]; applied: boolean } {
    const db = this.database();
    db.exec("BEGIN IMMEDIATE");
    try {
      const current = this.list();
      const requested = new Set(ids);
      if (requested.size !== ids.length || ids.length !== current.length ||
          current.some(({ id }) => !requested.has(id))) {
        db.exec("COMMIT");
        return { dimensions: current, applied: false };
      }
      const update = db.prepare("UPDATE life_dimensions SET position = ? WHERE id = ?");
      ids.forEach((id, index) => update.run(index + 1, id));
      const dimensions = this.list();
      db.exec("COMMIT");
      return { dimensions, applied: true };
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  close(): void {
    this.db?.close();
    this.db = null;
  }

  private database(): DatabaseSync {
    if (this.db) return this.db;

    mkdirSync(dirname(this.filePath), { recursive: true });
    const db = new DatabaseSync(this.filePath);
    try {
      db.exec("PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; BEGIN IMMEDIATE");
      const version = db.prepare("PRAGMA user_version").get()?.["user_version"];
      if (version === 0) {
        db.exec(`
          CREATE TABLE life_dimensions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 100),
            color TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            request_id TEXT UNIQUE
          ) STRICT
        `);
        const insert = db.prepare(
          "INSERT INTO life_dimensions (name, color, created_at, updated_at) VALUES (?, ?, ?, ?)",
        );
        const now = new Date().toISOString();
        for (const [name, color] of starterDimensions) {
          insert.run(name, color, now, now);
        }
      }
      if (version === 0 || version === 1) {
        db.exec(`
          ALTER TABLE life_dimensions ADD COLUMN position INTEGER NOT NULL DEFAULT 0;
          UPDATE life_dimensions SET position = id;
          PRAGMA user_version = 2;
        `);
      }
      db.exec("COMMIT");
      this.db = db;
      return db;
    } catch (error) {
      if (db.isTransaction) db.exec("ROLLBACK");
      db.close();
      throw error;
    }
  }
}

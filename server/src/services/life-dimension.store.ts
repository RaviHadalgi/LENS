import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

import type { LifeDimension, LifeDimensionInput, LifeGoal, LifeGoalInput } from "../models/life.model";

const DEFAULT_PATH = resolve(process.cwd(), "data/lens-life.sqlite");
const columns = "id, name, color, created_at AS createdAt, updated_at AS updatedAt";
const goalColumns = `id, dimension_id AS dimensionId, title, goal_type AS type, frequency, description,
  created_at AS createdAt, updated_at AS updatedAt`;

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
    return this.writeTransaction((db) => {
      const current = this.list();
      if (!this.isCompleteOrder(current, ids)) {
        return { dimensions: current, applied: false };
      }
      const update = db.prepare("UPDATE life_dimensions SET position = ? WHERE id = ?");
      ids.forEach((id, index) => update.run(index + 1, id));
      return { dimensions: this.list(), applied: true };
    });
  }

  listGoals(dimensionId: number): LifeGoal[] | null {
    const db = this.database();
    if (!db.prepare("SELECT 1 FROM life_dimensions WHERE id = ?").get(dimensionId)) return null;
    return db.prepare(
      `SELECT ${goalColumns} FROM life_goals WHERE dimension_id = ? ORDER BY position, id`,
    ).all(dimensionId) as unknown as LifeGoal[];
  }

  createGoal(dimensionId: number, goal: LifeGoalInput, requestId: string): LifeGoal | null {
    const now = new Date().toISOString();
    const row = this.database().prepare(
      `INSERT INTO life_goals
       (dimension_id, title, goal_type, frequency, description, request_id, position, created_at, updated_at)
       SELECT id, ?, ?, ?, ?, ?,
         (SELECT COALESCE(MAX(position), 0) + 1 FROM life_goals WHERE dimension_id = life_dimensions.id),
         ?, ?
       FROM life_dimensions WHERE id = ?
       ON CONFLICT(dimension_id, request_id) DO UPDATE SET request_id = excluded.request_id
       RETURNING ${goalColumns}`,
    ).get(goal.title, goal.type, goal.frequency, goal.description, requestId, now, now, dimensionId);
    return row ? row as unknown as LifeGoal : null;
  }

  updateGoal(dimensionId: number, goalId: number, goal: LifeGoalInput): LifeGoal | null {
    const row = this.database().prepare(
      `UPDATE life_goals
       SET title = ?, goal_type = ?, frequency = ?, description = ?, updated_at = ?
       WHERE dimension_id = ? AND id = ? RETURNING ${goalColumns}`,
    ).get(goal.title, goal.type, goal.frequency, goal.description, new Date().toISOString(), dimensionId, goalId);
    return row ? row as unknown as LifeGoal : null;
  }

  deleteGoal(dimensionId: number, goalId: number): boolean {
    return this.database().prepare(
      "DELETE FROM life_goals WHERE dimension_id = ? AND id = ?",
    ).run(dimensionId, goalId).changes === 1;
  }

  reorderGoals(dimensionId: number, ids: readonly number[]): { goals: LifeGoal[]; applied: boolean } | null {
    return this.writeTransaction((db) => {
      const current = this.listGoals(dimensionId);
      if (!current) return null;
      if (!this.isCompleteOrder(current, ids)) {
        return { goals: current, applied: false };
      }
      const update = db.prepare("UPDATE life_goals SET position = ? WHERE dimension_id = ? AND id = ?");
      ids.forEach((id, index) => update.run(index + 1, dimensionId, id));
      const byId = new Map(current.map((goal) => [goal.id, goal]));
      return { goals: ids.map((id) => byId.get(id)!), applied: true };
    });
  }

  private isCompleteOrder(current: readonly { id: number }[], ids: readonly number[]): boolean {
    const requested = new Set(ids);
    return requested.size === ids.length && ids.length === current.length &&
      current.every(({ id }) => requested.has(id));
  }

  private writeTransaction<T>(operation: (db: DatabaseSync) => T): T {
    const db = this.database();
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = operation(db);
      db.exec("COMMIT");
      return result;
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
      db.exec("PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; BEGIN IMMEDIATE");
      const version = Number(db.prepare("PRAGMA user_version").get()?.["user_version"]);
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
      if (version < 3) {
        db.exec(`
          CREATE TABLE life_goals (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            dimension_id INTEGER NOT NULL REFERENCES life_dimensions(id) ON DELETE CASCADE,
            title TEXT NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 120),
            goal_type TEXT NOT NULL CHECK(length(trim(goal_type)) BETWEEN 1 AND 80),
            frequency TEXT NOT NULL CHECK(length(trim(frequency)) BETWEEN 1 AND 80),
            description TEXT NOT NULL CHECK(length(description) <= 2000),
            request_id TEXT NOT NULL,
            position INTEGER NOT NULL CHECK(position > 0),
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            UNIQUE(dimension_id, request_id)
          ) STRICT;
          CREATE INDEX life_goals_dimension_position ON life_goals(dimension_id, position, id);
          PRAGMA user_version = 3;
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

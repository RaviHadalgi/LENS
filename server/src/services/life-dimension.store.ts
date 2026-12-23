import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import type { LifeCheckIn, LifeCheckInInput, LifeDimension, LifeDimensionInput, LifeGoal, LifeGoalInput } from "../models/life.model";
import { dataDirectory, databaseNames } from "./database-paths";

const DEFAULT_PATH = join(dataDirectory, databaseNames.life);
const columns = "id, name, color, description, created_at AS createdAt, updated_at AS updatedAt";
const goalColumns = `id, dimension_id AS dimensionId, title, goal_type AS type, frequency, description,
  created_at AS createdAt, updated_at AS updatedAt`;

export const defaultDimensionColor = '#5483BF';
export const dimensionNameKey = (name: string) => name.normalize('NFKC').trim().toLowerCase();

const starterDimensions = [
  ["Personal growth", "#5483BF", "Develop the habits, self-awareness, and skills that help you become the person you want to be."],
  ["Physical health", "#7499C6", "Make room for movement, rest, nutrition, and everyday care for your body."],
  ["Mental & emotional health", "#41968D", "Notice what affects your mood and energy, and make time for emotional support and recovery."],
  ["Career & professional growth", "#6AB0A1", "Build skills, pursue meaningful work, and plan the next steps in your career."],
  ["Financial well-being", "#86AC68", "Understand your spending, saving, and financial commitments so you can plan for what matters to you."],
  ["Romantic relationships", "#A2B976", "Make time for connection, communication, trust, and shared priorities in your romantic life."],
  ["Family", "#C7AC60", "Stay connected with family and make time for shared moments, support, and responsibilities."],
  ["Friendships & social life", "#D1A26E", "Maintain friendships, meet new people, and make time for social activities you enjoy."],
  ["Intellectual growth", "#D28D6E", "Follow your curiosity through reading, study, discussion, or exploring unfamiliar ideas."],
  ["Spirituality & inner peace", "#C77C88", "Make time for reflection, meaning, and practices that align with your beliefs and values."],
  ["Adventure & experiences", "#B382B5", "Plan new experiences, explore unfamiliar places, and make room for adventures you want to try."],
  ["Creativity & hobbies", "#9789BE", "Make time to create, play, and enjoy interests that matter to you."],
  ["Contribution & community", "#7987BC", "Give time, skills, or support to people, causes, and communities you care about."],
  ["Living environment", "#668CA6", "Care for the spaces where you live and work so they support your daily routines."],
  ["Life management & independence", "#5797B0", "Build practical skills and routines for managing your time, responsibilities, and everyday decisions."],
] as const;

export class LifeDimensionStore {
  private db: DatabaseSync | null = null;

  constructor(private readonly filePath = DEFAULT_PATH) {}

  list(): LifeDimension[] {
    return this.database().prepare(
      `SELECT ${columns} FROM life_dimensions ORDER BY position, id`,
    ).all() as unknown as LifeDimension[];
  }

  importSourceCategories(categories: ReadonlyArray<{ id: number; name: string }>): Map<number, number> {
    return this.writeTransaction((db) => {
      const links = this.sourceCategoryDimensionIds();
      const byName = new Map<string, number>();
      for (const dimension of this.list()) {
        const key = dimensionNameKey(dimension.name);
        if (!byName.has(key)) byName.set(key, dimension.id);
      }
      const insert = db.prepare('INSERT INTO legacy_source_category_dimensions VALUES (?, ?)');
      for (const category of categories) {
        if (links.has(category.id)) continue;
        const key = dimensionNameKey(category.name);
        const dimensionId = byName.get(key) ?? this.create(
          { name: category.name, color: defaultDimensionColor }, `source-category:${category.id}`,
        ).id;
        byName.set(key, dimensionId);
        insert.run(category.id, dimensionId);
        links.set(category.id, dimensionId);
      }
      return links;
    });
  }

  sourceCategoryDimensionIds(): Map<number, number> {
    const rows = this.database().prepare('SELECT category_id AS categoryId, dimension_id AS dimensionId FROM legacy_source_category_dimensions')
      .all() as Array<{ categoryId: number; dimensionId: number }>;
    return new Map(rows.map(({ categoryId, dimensionId }) => [categoryId, dimensionId]));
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

  update(id: number, dimension: LifeDimensionInput & { description?: string }): LifeDimension | null {
    const row = this.database().prepare(
      `UPDATE life_dimensions SET name = ?, color = ?, description = COALESCE(?, description), updated_at = ?
       WHERE id = ? RETURNING ${columns}`,
    ).get(dimension.name, dimension.color, dimension.description ?? null, new Date().toISOString(), id);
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

  private checkInFromRow(row: { id: number; createdAt: string; data: string }): LifeCheckIn {
    const { data, ...metadata } = row;
    return { ...(JSON.parse(data) as Omit<LifeCheckIn, "id" | "createdAt">), ...metadata };
  }

  listCheckIns(): LifeCheckIn[] {
    const rows = this.database().prepare(
      "SELECT id, created_at AS createdAt, data FROM life_check_ins ORDER BY id DESC",
    ).all() as unknown as Array<{ id: number; createdAt: string; data: string }>;
    return rows.map((row) => this.checkInFromRow(row));
  }

  getCheckIn(id: number): LifeCheckIn | null {
    const row = this.database().prepare(
      "SELECT id, created_at AS createdAt, data FROM life_check_ins WHERE id = ?",
    ).get(id) as { id: number; createdAt: string; data: string } | undefined;
    return row ? this.checkInFromRow(row) : null;
  }

  saveCheckIn(input: LifeCheckInInput, requestId: string): LifeCheckIn | null {
    return this.writeTransaction((db) => {
      const previous = db.prepare(
        "SELECT id, created_at AS createdAt, data FROM life_check_ins WHERE request_id = ?",
      ).get(requestId) as { id: number; createdAt: string; data: string } | undefined;
      if (previous) return this.checkInFromRow(previous);
      const byId = new Map(input.ratings.map((rating) => [rating.dimensionId, rating]));
      const ratings = this.list().flatMap(({ id, name }) => {
        const rating = byId.get(id);
        return rating ? [{ ...rating, name }] : [];
      });
      if (ratings.length !== input.ratings.length) return null;
      const data = JSON.stringify({ ...input, ratings });
      const row = db.prepare(
        "INSERT INTO life_check_ins (created_at, data, request_id) VALUES (?, ?, ?) RETURNING id, created_at AS createdAt, data",
      ).get(new Date().toISOString(), data, requestId) as unknown as { id: number; createdAt: string; data: string };
      return this.checkInFromRow(row);
    });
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
      if (version < 4) {
        db.exec(`
          ALTER TABLE life_dimensions ADD COLUMN description TEXT NOT NULL DEFAULT '' CHECK(length(description) <= 2000);
          PRAGMA user_version = 4;
        `);
        const describeStarter = db.prepare("UPDATE life_dimensions SET description = ? WHERE id = ? AND name = ?");
        starterDimensions.forEach(([name, , description], index) => describeStarter.run(description, index + 1, name));
      }
      if (version < 5) {
        db.exec(`
          CREATE TABLE life_check_ins (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            created_at TEXT NOT NULL,
            data TEXT NOT NULL CHECK(json_valid(data)),
            request_id TEXT NOT NULL UNIQUE
          ) STRICT;
          PRAGMA user_version = 5;
        `);
      }
      if (version < 6) {
        // Retain old IDs for saved chat scopes, including dimensions deleted later.
        db.exec(`
          CREATE TABLE legacy_source_category_dimensions (
            category_id INTEGER PRIMARY KEY,
            dimension_id INTEGER NOT NULL
          ) STRICT;
          PRAGMA user_version = 6;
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

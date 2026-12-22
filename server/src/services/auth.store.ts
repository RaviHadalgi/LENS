import { closeSync, mkdirSync, openSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { dataDirectory, databaseNames } from "./database-paths";
import { hashPassword, maximumHintLength, readPasswordHash } from "./password.service";
import type { TrackerSignInBucket } from "../models/tracker.model";

export const ownerUsername = "admin";

export interface OwnerCredentials {
  username: string;
  passwordHash: string;
  hintQuestion: string;
  hint: string;
  mustChangePassword: number;
  version: number;
}

export class AuthStore {
  private db: DatabaseSync | undefined;
  private initializing: Promise<void> | undefined;

  constructor(
    private readonly path = join(dataDirectory, databaseNames.auth),
    private readonly legacyEnv: NodeJS.ProcessEnv = process.env,
  ) {}

  async getOwner(): Promise<OwnerCredentials> {
    const db = this.database();
    const read = db.prepare(`SELECT username, password_hash AS passwordHash, hint_question AS hintQuestion,
      hint, must_change_password AS mustChangePassword, version FROM owner_credentials WHERE id = 1`);
    const current = read.get();
    if (current) return current as unknown as OwnerCredentials;

    this.initializing ??= this.createOwner(db).finally(() => { this.initializing = undefined; });
    await this.initializing;
    return read.get() as unknown as OwnerCredentials;
  }

  changePassword(version: number, passwordHash: string, hintQuestion: string, hint: string): boolean {
    return this.database().prepare(`
      UPDATE owner_credentials
      SET password_hash = ?, hint_question = ?, hint = ?, must_change_password = 0, version = version + 1
      WHERE id = 1 AND version = ?
    `).run(passwordHash, hintQuestion, hint, version).changes === 1;
  }

  recordSignIn(startedAt: Date): void {
    this.database().prepare("INSERT INTO auth_sign_ins (started_at) VALUES (?)").run(startedAt.toISOString());
  }

  listSignInBuckets(since: string): TrackerSignInBucket[] {
    return this.database().prepare(`
      SELECT CASE WHEN started_at >= ? THEN DATE(started_at) END AS date, COUNT(*) AS total
      FROM auth_sign_ins
      GROUP BY date
    `).all(since) as unknown as TrackerSignInBucket[];
  }

  close(): void {
    this.db?.close();
    this.db = undefined;
  }

  private async createOwner(db: DatabaseSync): Promise<void> {
    const legacyHash = this.legacyEnv.LENS_PASSWORD_HASH;
    const imported = readPasswordHash(legacyHash) !== null;
    const passwordHash = imported ? legacyHash! : await hashPassword("admin");
    const hint = imported ? Buffer.from(this.legacyEnv.LENS_PASSWORD_HINT ?? "", "base64url")
      .toString("utf8").trim().slice(0, maximumHintLength) : "";
    db.prepare(`
      INSERT OR IGNORE INTO owner_credentials (id, username, password_hash, hint_question, hint, must_change_password, version)
      VALUES (1, ?, ?, ?, ?, ?, 1)
    `).run(ownerUsername, passwordHash, hint ? "Password hint" : "", hint, imported ? 0 : 1);
  }

  private database(): DatabaseSync {
    if (this.db) return this.db;
    mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 });
    closeSync(openSync(this.path, "a", 0o600));
    const db = new DatabaseSync(this.path, { timeout: 5000 });
    try {
      db.exec(`CREATE TABLE IF NOT EXISTS owner_credentials (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        username TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        hint_question TEXT NOT NULL,
        hint TEXT NOT NULL,
        must_change_password INTEGER NOT NULL CHECK (must_change_password IN (0, 1)),
        version INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS auth_sign_ins (
        id INTEGER PRIMARY KEY,
        started_at TEXT NOT NULL
      ) STRICT;`);
    } catch (error) {
      db.close();
      throw error;
    }
    this.db = db;
    return db;
  }
}

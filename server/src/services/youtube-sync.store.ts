import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";
import type { VideoProcessingResult } from "./video-processing.service";
import type { QuizAnalysis, QuizAnalysisAttempt, QuizAnalysisTopic } from "../models/life.model";
import type { TrackerCounts, TrackerDay, TrackerOverview } from "../models/tracker.model";
import type { CompareVideo } from "../models/compare.model";
import { dataDirectory, databaseNames } from "./database-paths";

import type {
  AskSuggestionSource,
  QuizResult,
  QuizTopic,
  ReviewQueue,
  ReviewQueueVideo,
  SourceQuiz,
  SourceProfile,
  SourceType,
  SourceStatement,
  SourceVideo,
  YouTubeRecentVideo,
  YouTubeSyncState,
} from "../models/source.model";

const DEFAULT_PATH = join(dataDirectory, databaseNames.library);

function readSourceStatements(stored: string | null): SourceStatement[] {
  if (!stored) return [];
  try {
    const parsed = JSON.parse(stored) as { claims?: unknown } | unknown[] | null;
    const claims = Array.isArray(parsed) ? parsed : parsed?.claims;
    if (!Array.isArray(claims)) return [];
    return claims.flatMap((value): SourceStatement[] => {
      if (!value || typeof value !== "object") return [];
      const { text, context, startSeconds, endSeconds } = value as Record<string, unknown>;
      if (typeof text !== "string") return [];
      return [{
        text,
        context: typeof context === "string" ? context : "",
        startSeconds: typeof startSeconds === "number" ? startSeconds : null,
        endSeconds: typeof endSeconds === "number" ? endSeconds : null,
      }];
    });
  } catch {
    return [];
  }
}
const quizPercentageSql = "CAST(ROUND(100.0 * q.correct_count / q.question_count) AS INTEGER)";
const latestQuizPercentageSql = `
  (SELECT ${quizPercentageSql}
   FROM quiz_attempts q
   WHERE q.source_key = ? AND q.video_id = yv.video_id
     AND q.version_id = yv.current_version_id AND q.completed_at IS NOT NULL
   ORDER BY q.completed_at DESC, q.rowid DESC
   LIMIT 1)
`;
const trackerLibrarySql = `
  SELECT v.video_id, v.discovered_at, COALESCE(v.status, 'discovered') AS status
  FROM youtube_videos v
  WHERE v.video_id IN (
    SELECT m.video_id FROM source_video_memberships m JOIN source_accounts s USING (source_key)
  )
`;

export interface SourceInventory {
  contentCount: number;
}

export interface SourceCategory {
  id: number;
  name: string;
  sourceKeys: string[];
}

export interface SourceAccount {
  sourceKey: string;
  platform: "youtube";
  sourceType: SourceType;
  externalId: string;
  url: string;
  handle: string | null;
  status: "active" | "needs-review" | "failed";
  lastCheckedAt: string | null;
  lastSuccessfulSyncAt: string | null;
  createdAt: string;
  updatedAt: string;
  displayName?: string | null;
  profile?: SourceProfile | null;
  historyCursor?: string | null;
}

export interface UpsertSourceAccountInput {
  sourceKey: string;
  platform: "youtube";
  sourceType: SourceType;
  externalId: string;
  url: string;
  handle: string | null;
  status: SourceAccount["status"];
  lastCheckedAt: string | null;
  lastSuccessfulSyncAt: string | null;
  displayName?: string | null;
  profile?: SourceProfile;
  historyCursor?: string | null;
}

export interface DeletedSourceData {
  sourceKey: string;
  deletedVideos: number;
  deletedProcessingAttempts: number;
  deletedContentVersions: number;
}

export interface DeletedVideoTranscriptData {
  sourceKey: string;
  videoId: string;
  deletedProcessingAttempts: number;
  deletedContentVersions: number;
}

export interface StoredTranscriptFetch {
  status: "available" | "unavailable" | "failed" | "removed" | null;
  videoStatus: SourceVideo["status"];
  currentVersionId: number | null;
}

export interface SaveTranscriptFetchInput {
  status: Exclude<StoredTranscriptFetch["status"], null | "removed">;
  provider: string;
  language: string | null;
  segments: SourceStatement[];
}

export class YouTubeSyncStore {
  private readonly filePath: string;
  private db: DatabaseSync | null = null;

  constructor(filePath = DEFAULT_PATH) {
    this.filePath = filePath;
  }

  private videoOwner(
    db: DatabaseSync,
    videoId: string,
    sourceKey: string,
  ): string | null {
    const row = db
      .prepare(
        `SELECT yv.source_key AS owner FROM youtube_videos yv
       WHERE yv.video_id = ? AND (yv.source_key = ? OR EXISTS (
         SELECT 1 FROM source_video_links l WHERE l.video_id = yv.video_id AND l.source_key = ?
       ))`,
      )
      .get(videoId, sourceKey, sourceKey) as
      { owner: string | null } | undefined;
    return row?.owner ?? null;
  }

  async hasSourceVideo(videoId: string, sourceKey: string): Promise<boolean> {
    return this.videoOwner(this.database(), videoId, sourceKey) !== null;
  }

  async saveSourceVideo(
    sourceKey: string,
    video: YouTubeRecentVideo,
  ): Promise<boolean> {
    const db = this.database();
    db.exec("BEGIN IMMEDIATE");
    try {
      const alreadySaved =
        this.videoOwner(db, video.videoId, sourceKey) !== null;
      db.prepare(
        `INSERT INTO youtube_videos (source_key, video_id, title, url, published_at, discovered_at, status)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(video_id) DO UPDATE SET
           source_key = COALESCE(youtube_videos.source_key, excluded.source_key),
           title = COALESCE(youtube_videos.title, excluded.title),
           published_at = COALESCE(youtube_videos.published_at, excluded.published_at)`,
      ).run(
        sourceKey,
        video.videoId,
        video.title,
        video.url,
        video.publishedAt,
        video.discoveredAt ?? null,
        video.status ?? "discovered",
      );
      if (!this.videoOwner(db, video.videoId, sourceKey)) {
        db.prepare(
          "INSERT INTO source_video_links (source_key, video_id) VALUES (?, ?)",
        ).run(sourceKey, video.videoId);
      }
      db.exec("COMMIT");
      return !alreadySaved;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  async beginProcessing(
    videoId: string,
    sourceKey: string,
  ): Promise<
    | { status: "started"; attemptId: number }
    | { status: "not-found" | "conflict" }
  > {
    const db = this.database();
    db.exec("BEGIN IMMEDIATE");
    try {
      const owner = this.videoOwner(db, videoId, sourceKey);
      const video = db
        .prepare(
          "SELECT status FROM youtube_videos WHERE video_id = ? AND source_key = ?",
        )
        .get(videoId, owner) as { status: string | null } | undefined;
      if (!owner || !video) {
        db.exec("COMMIT");
        return { status: "not-found" };
      }
      const active = db
        .prepare(
          "SELECT 1 FROM video_processing_attempts WHERE video_id = ? AND status = 'processing'",
        )
        .get(videoId);
      if (
        active ||
        !["needs-review", "failed", "processed"].includes(video.status ?? "")
      ) {
        db.exec("COMMIT");
        return { status: "conflict" };
      }
      const inserted = db
        .prepare(
          `INSERT INTO video_processing_attempts
        (video_id, source_key, status, started_at) VALUES (?, ?, 'processing', ?)`,
        )
        .run(videoId, owner, new Date().toISOString());
      db.prepare(
        "UPDATE youtube_videos SET status = 'processing' WHERE video_id = ? AND source_key = ?",
      ).run(videoId, owner);
      db.exec("COMMIT");
      return { status: "started", attemptId: Number(inserted.lastInsertRowid) };
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  async finishProcessing(
    attemptId: number,
    result: VideoProcessingResult | null,
    error: string | null,
  ): Promise<{
    status: "processed" | "unchanged" | "failed";
    versionId: number | null;
  }> {
    const db = this.database();
    db.exec("BEGIN IMMEDIATE");
    try {
      const attempt = db
        .prepare(
          "SELECT video_id, source_key FROM video_processing_attempts WHERE id = ? AND status = 'processing'",
        )
        .get(attemptId) as { video_id: string; source_key: string } | undefined;
      if (!attempt) throw new Error("Active processing attempt not found.");
      let status: "processed" | "unchanged" | "failed" = result
        ? "processed"
        : "failed";
      let versionId: number | null = null;
      if (result) {
        const exact = db
          .prepare(
            "SELECT id FROM content_versions WHERE video_id = ? AND content_hash = ?",
          )
          .get(attempt.video_id, result.contentHash) as
          { id: number } | undefined;
        const existing =
          exact ??
          this.findLegacyTranscriptVersion(db, attempt.video_id, result);
        if (existing) {
          status = "unchanged";
          versionId = existing.id;
        } else {
          const version = db
            .prepare(
              `INSERT INTO content_versions
            (video_id, source_key, content_hash, provider, processor_version, result_json, created_at, status)
            VALUES (?, ?, ?, ?, ?, ?, ?, 'processed')`,
            )
            .run(
              attempt.video_id,
              attempt.source_key,
              result.contentHash,
              result.provider,
              result.processorVersion,
              JSON.stringify(result),
              new Date().toISOString(),
            );
          versionId = Number(version.lastInsertRowid);
        }
      }
      const updated = db
        .prepare(
          "UPDATE youtube_videos SET status = ? WHERE video_id = ? AND source_key = ? AND status = 'processing'",
        )
        .run(
          result ? "processed" : "failed",
          attempt.video_id,
          attempt.source_key,
        );
      if (updated.changes !== 1)
        throw new Error("Video ownership or processing state changed.");
      if (versionId !== null) {
        db.prepare(
          "UPDATE youtube_videos SET current_version_id = ? WHERE video_id = ?",
        ).run(versionId, attempt.video_id);
      }
      db.prepare(
        `UPDATE video_processing_attempts SET status = ?, finished_at = ?, result_json = NULL, error = ?, content_version_id = ? WHERE id = ?`,
      ).run(
        status === "unchanged" ? "processed" : status,
        new Date().toISOString(),
        error,
        versionId,
        attemptId,
      );
      db.exec("COMMIT");
      return { status, versionId };
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  private findLegacyTranscriptVersion(
    db: DatabaseSync,
    videoId: string,
    result: VideoProcessingResult,
  ): { id: number } | undefined {
    if (result.processorVersion !== "transcript-source-statements-v2") return;

    // Older versions used a whitespace-normalized identity. Reuse them only if the saved text matches exactly.
    const legacy = db
      .prepare(
        `SELECT id, result_json AS resultJson FROM content_versions
       WHERE video_id = ? AND provider = ? AND processor_version = 'transcript-source-statements-v1'
       ORDER BY id DESC`,
      )
      .iterate(videoId, result.provider) as Iterable<{
      id: number;
      resultJson: string;
    }>;
    for (const { id, resultJson } of legacy) {
      try {
        const saved = JSON.parse(resultJson) as { claims?: unknown } | null;
        if (isDeepStrictEqual(saved?.claims, result.claims)) return { id };
      } catch {
        // Ignore malformed legacy results while looking for an exact match.
      }
    }
  }

  async listProcessingAttempts(videoId: string, sourceKey: string) {
    return this.database()
      .prepare(
        `SELECT id, status, started_at AS startedAt,
      finished_at AS finishedAt, result_json AS resultJson, error,
      content_version_id AS contentVersionId
      FROM video_processing_attempts WHERE video_id = ? AND source_key = ? ORDER BY id`,
      )
      .all(videoId, sourceKey);
  }

  async listContentVersions(videoId: string, sourceKey: string) {
    return this.database()
      .prepare(
        `SELECT id, content_hash AS contentHash,
      provider, processor_version AS processorVersion, result_json AS resultJson,
      created_at AS createdAt, status FROM content_versions
      WHERE video_id = ? AND source_key = ? ORDER BY id`,
      )
      .all(videoId, sourceKey);
  }

  async getSource(sourceKey: string): Promise<YouTubeSyncState | null> {
    const account = await this.getSourceAccount(sourceKey);

    if (!account) {
      return null;
    }

    return {
      sourceId: account.sourceKey,
      channelId: account.externalId,
      channelUrl: account.url,
      handle: account.handle,
      lastCheckedAt: account.lastCheckedAt,
      lastSuccessfulSyncAt: account.lastSuccessfulSyncAt,
    };
  }

  async getSourceAccount(sourceKey: string): Promise<SourceAccount | null> {
    const row = this.database()
      .prepare(
        `
        SELECT
          source_key AS sourceKey,
          platform,
          source_type AS sourceType,
          external_id AS externalId,
          url,
          handle,
          display_name AS displayName,
          profile_json AS profileJson,
          history_cursor AS historyCursor,
          status,
          last_checked_at AS lastCheckedAt,
          last_successful_sync_at AS lastSuccessfulSyncAt,
          created_at AS createdAt,
          updated_at AS updatedAt
        FROM source_accounts
        WHERE source_key = ?
      `,
      )
      .get(sourceKey) as unknown as
      (SourceAccount & { profileJson: string | null }) | undefined;

    if (!row) return null;
    const { profileJson, ...account } = row;
    return {
      ...account,
      profile: profileJson ? (JSON.parse(profileJson) as SourceProfile) : null,
    };
  }

  async listSourceAccounts(): Promise<Array<SourceAccount & SourceInventory>> {
    const rows = this.database()
      .prepare(
        `
      SELECT
        sa.source_key AS sourceKey,
        sa.platform,
        sa.source_type AS sourceType,
        sa.external_id AS externalId,
        sa.url,
        sa.handle,
        sa.display_name AS displayName,
        sa.status,
        sa.last_checked_at AS lastCheckedAt,
        sa.last_successful_sync_at AS lastSuccessfulSyncAt,
        sa.created_at AS createdAt,
        sa.updated_at AS updatedAt,
        (SELECT COUNT(*) FROM source_video_memberships m WHERE m.source_key = sa.source_key) AS contentCount
      FROM source_accounts sa
      ORDER BY sa.updated_at DESC
      `,
      )
      .all() as unknown as Array<SourceAccount & SourceInventory>;

    return rows;
  }

  migrateSourceCategories(resolveDimensions: (categories: Array<Pick<SourceCategory, 'id' | 'name'>>) => Map<number, number>): void {
    const db = this.database();
    if (!db.prepare('SELECT 1 FROM source_categories LIMIT 1').get()) return;
    db.exec('BEGIN IMMEDIATE');
    try {
      const categories = db.prepare('SELECT id, name FROM source_categories ORDER BY id')
        .all() as Array<Pick<SourceCategory, 'id' | 'name'>>;
      if (categories.length) {
        const dimensionIds = resolveDimensions(categories);
        const migrate = db.prepare(`
          INSERT OR IGNORE INTO source_dimension_memberships (source_key, dimension_id)
          SELECT source_key, ? FROM source_category_memberships WHERE category_id = ?
        `);
        for (const category of categories) migrate.run(dimensionIds.get(category.id)!, category.id);
        db.exec('DELETE FROM source_categories');
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  listSourceDimensionMemberships(): Map<number, string[]> {
    const rows = this.database().prepare(`
      SELECT dimension_id AS dimensionId, json_group_array(source_key) AS members
      FROM source_dimension_memberships GROUP BY dimension_id
    `).all() as Array<{ dimensionId: number; members: string }>;
    return new Map(rows.map(({ dimensionId, members }) => [dimensionId, JSON.parse(members)]));
  }

  setSourceDimensions(sourceKey: string, dimensionIds: readonly number[]): 'updated' | 'missing-source' {
    const db = this.database();
    db.exec('BEGIN IMMEDIATE');
    try {
      if (!db.prepare('SELECT 1 FROM source_accounts WHERE source_key = ?').get(sourceKey)) {
        db.exec('ROLLBACK');
        return 'missing-source';
      }
      db.prepare('DELETE FROM source_dimension_memberships WHERE source_key = ?').run(sourceKey);
      db.prepare(`INSERT INTO source_dimension_memberships (source_key, dimension_id)
        SELECT ?, value FROM json_each(?)`).run(sourceKey, JSON.stringify([...new Set(dimensionIds)]));
      db.exec('COMMIT');
      return 'updated';
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  removeSourceDimension(id: number): void {
    this.database().prepare('DELETE FROM source_dimension_memberships WHERE dimension_id = ?').run(id);
  }

  async deleteSource(sourceKey: string): Promise<DeletedSourceData | null> {
    const db = this.database();
    db.exec("BEGIN IMMEDIATE");

    try {
      const source = db
        .prepare("SELECT 1 FROM source_accounts WHERE source_key = ?")
        .get(sourceKey);

      if (!source) {
        db.exec("COMMIT");
        return null;
      }

      const shared = db
        .prepare(
          `SELECT v.video_id AS videoId, MIN(l.source_key) AS nextOwner
         FROM youtube_videos v JOIN source_video_links l ON l.video_id = v.video_id
         JOIN source_accounts sa ON sa.source_key = l.source_key
         WHERE v.source_key = ? AND l.source_key <> ?
         GROUP BY v.video_id`,
        )
        .all(sourceKey, sourceKey) as unknown as Array<{
        videoId: string;
        nextOwner: string;
      }>;
      for (const { videoId, nextOwner } of shared) {
        db.prepare(
          "UPDATE youtube_videos SET source_key = ? WHERE video_id = ?",
        ).run(nextOwner, videoId);
        db.prepare(
          "UPDATE video_processing_attempts SET source_key = ? WHERE video_id = ?",
        ).run(nextOwner, videoId);
        db.prepare(
          "UPDATE content_versions SET source_key = ? WHERE video_id = ?",
        ).run(nextOwner, videoId);
        db.prepare(
          "DELETE FROM source_video_links WHERE source_key = ? AND video_id = ?",
        ).run(nextOwner, videoId);
      }
      db.prepare("DELETE FROM source_video_links WHERE source_key = ?").run(
        sourceKey,
      );

      const processingAttempts = db
        .prepare("DELETE FROM video_processing_attempts WHERE source_key = ?")
        .run(sourceKey);
      const contentVersions = db
        .prepare("DELETE FROM content_versions WHERE source_key = ?")
        .run(sourceKey);
      const videos = db
        .prepare("DELETE FROM youtube_videos WHERE source_key = ?")
        .run(sourceKey);
      const sourceAccount = db
        .prepare("DELETE FROM source_accounts WHERE source_key = ?")
        .run(sourceKey);

      if (sourceAccount.changes !== 1) {
        throw new Error("Source account changed during deletion.");
      }

      db.exec("COMMIT");

      return {
        sourceKey,
        deletedVideos: Number(videos.changes),
        deletedProcessingAttempts: Number(processingAttempts.changes),
        deletedContentVersions: Number(contentVersions.changes),
      };
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  async deleteVideoTranscript(
    videoId: string,
    sourceKey: string,
  ): Promise<DeletedVideoTranscriptData | null> {
    const db = this.database();
    db.exec("BEGIN IMMEDIATE");

    try {
      const owner = this.videoOwner(db, videoId, sourceKey);
      const video = db
        .prepare(
          `SELECT 1 FROM youtube_videos
           WHERE video_id = ? AND source_key = ?
             AND (current_version_id IS NOT NULL OR transcript_segments_json IS NOT NULL)`,
        )
        .get(videoId, owner);

      if (!video) {
        db.exec("COMMIT");
        return null;
      }

      const processingAttempts = db
        .prepare(
          "DELETE FROM video_processing_attempts WHERE video_id = ? AND source_key = ?",
        )
        .run(videoId, owner);
      const contentVersions = db
        .prepare(
          "DELETE FROM content_versions WHERE video_id = ? AND source_key = ?",
        )
        .run(videoId, owner);
      const updatedVideo = db
        .prepare(
          `UPDATE youtube_videos
           SET current_version_id = NULL,
               status = CASE WHEN status = 'skipped' THEN status ELSE 'needs-review' END,
               transcript_fetch_status = 'removed',
               transcript_language = NULL,
               transcript_provider = NULL,
               transcript_segments_json = NULL,
               transcript_fetched_at = NULL
           WHERE video_id = ? AND source_key = ?`,
        )
        .run(videoId, owner);

      if (updatedVideo.changes !== 1) {
        throw new Error("Video ownership changed during transcript deletion.");
      }

      db.exec("COMMIT");

      return {
        sourceKey,
        videoId,
        deletedProcessingAttempts: Number(processingAttempts.changes),
        deletedContentVersions: Number(contentVersions.changes),
      };
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  async updateVideoStatus(
    videoId: string,
    sourceKey: string,
    status: NonNullable<YouTubeRecentVideo["status"]>,
  ): Promise<boolean> {
    const result = this.database()
      .prepare(
        `
      UPDATE youtube_videos
      SET status = ?
      WHERE video_id = ?
        AND source_key = ?
      `,
      )
      .run(status, videoId, sourceKey);

    return result.changes > 0;
  }

  async transitionVideoStatus(
    videoId: string,
    sourceKey: string,
    status: "needs-review" | "skipped",
  ): Promise<"updated" | "not-found" | "conflict"> {
    const db = this.database();
    const owner = this.videoOwner(db, videoId, sourceKey);
    if (!owner) return "not-found";
    const video = db
      .prepare(
        "SELECT status FROM youtube_videos WHERE video_id = ? AND source_key = ?",
      )
      .get(videoId, owner) as
      { status: NonNullable<SourceVideo["status"]> | null } | undefined;
    if (!video) return "not-found";

    if (status === "skipped" && video.status === "skipped") return "updated";
    const allowed =
      status === "needs-review"
        ? ["discovered", "failed", "skipped"]
        : ["discovered", "needs-review", "failed", "processed"];
    if (!allowed.includes(video.status ?? "discovered")) return "conflict";

    const result = db
      .prepare(
        "UPDATE youtube_videos SET status = ? WHERE video_id = ? AND source_key = ? AND status IS ?",
      )
      .run(status, videoId, owner, video.status);
    return result.changes === 1 ? "updated" : "conflict";
  }

  async upsertSourceAccount(source: UpsertSourceAccountInput): Promise<void> {
    const now = new Date().toISOString();

    this.database()
      .prepare(
        `
        INSERT INTO source_accounts (
          source_key,
          platform,
          source_type,
          external_id,
          url,
          handle,
          status,
          display_name,
          profile_json,
          history_cursor,
          last_checked_at,
          last_successful_sync_at,
          created_at,
          updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(source_key) DO UPDATE SET
          platform = excluded.platform,
          source_type = excluded.source_type,
          external_id = excluded.external_id,
          url = excluded.url,
          handle = excluded.handle,
          status = excluded.status,
          display_name = COALESCE(excluded.display_name, source_accounts.display_name),
          profile_json = COALESCE(excluded.profile_json, source_accounts.profile_json),
          history_cursor = COALESCE(excluded.history_cursor, source_accounts.history_cursor),
          last_checked_at = excluded.last_checked_at,
          last_successful_sync_at =
            excluded.last_successful_sync_at,
          updated_at = excluded.updated_at
      `,
      )
      .run(
        source.sourceKey,
        source.platform,
        source.sourceType,
        source.externalId,
        source.url,
        source.handle,
        source.status,
        source.displayName ?? null,
        source.profile ? JSON.stringify(source.profile) : null,
        source.historyCursor ?? null,
        source.lastCheckedAt,
        source.lastSuccessfulSyncAt,
        now,
        now,
      );
  }

  async updateSourceProfile(
    sourceKey: string,
    profile: SourceProfile,
  ): Promise<boolean> {
    return (
      this.database()
        .prepare(
          "UPDATE source_accounts SET profile_json = ?, display_name = ?, updated_at = ? WHERE source_key = ?",
        )
        .run(
          JSON.stringify(profile),
          profile.name,
          new Date().toISOString(),
          sourceKey,
        ).changes === 1
    );
  }

  /*
   * Compatibility wrapper used by the current YouTube sync service.
   *
   * Keep this while the sync service continues to work with
   * YouTubeSyncState.
   */
  async upsertSource(source: YouTubeSyncState): Promise<void> {
    await this.upsertSourceAccount({
      sourceKey: source.sourceId,
      platform: "youtube",
      sourceType: "channel",
      externalId: source.channelId,
      url: source.channelUrl,
      handle: source.handle,
      status: "active",
      lastCheckedAt: source.lastCheckedAt,
      lastSuccessfulSyncAt: source.lastSuccessfulSyncAt,
    });
  }

  async hasVideo(videoId: string): Promise<boolean> {
    const row = this.database()
      .prepare(
        `
        SELECT 1 AS found
        FROM youtube_videos
        WHERE video_id = ?
        LIMIT 1
      `,
      )
      .get(videoId) as { found: number } | undefined;

    return Boolean(row);
  }

  async getVideo(videoId: string): Promise<{
    videoId: string;
    sourceKey: string | null;
  } | null> {
    const row = this.database()
      .prepare(
        `
      SELECT
        video_id AS videoId,
        source_key AS sourceKey
      FROM youtube_videos
      WHERE video_id = ?
      LIMIT 1
      `,
      )
      .get(videoId) as
      | {
          videoId: string;
          sourceKey: string | null;
        }
      | undefined;

    return row ?? null;
  }

  async getOldestVideoDate(sourceKey: string): Promise<string | null> {
    const row = this.database()
      .prepare(
        `SELECT published_at AS publishedAt
       FROM youtube_videos WHERE video_id IN (SELECT video_id FROM source_video_memberships WHERE source_key = ?)
         AND julianday(published_at) IS NOT NULL
       ORDER BY julianday(published_at) LIMIT 1`,
      )
      .get(sourceKey) as { publishedAt: string } | undefined;
    return row?.publishedAt ?? null;
  }

  async listSourceVideos(
    sourceKey: string,
    videoId?: string,
    approvedLimit?: number,
  ): Promise<SourceVideo[]> {
    const rows = this.database()
      .prepare(
        `
      SELECT
        yv.video_id AS videoId,
        yv.title,
        yv.url,
        yv.published_at AS publishedAt,
        yv.discovered_at AS discoveredAt,
        yv.status,
        yv.current_version_id AS currentVersionId,
        ${latestQuizPercentageSql} AS latestQuizPercentage,
        cv.created_at AS processedAt,
        cv.result_json AS resultJson,
        yv.transcript_fetch_status AS transcriptFetchStatus,
        yv.transcript_language AS transcriptLanguage,
        yv.transcript_provider AS transcriptProvider,
        yv.transcript_segments_json AS transcriptSegmentsJson,
        yv.transcript_fetched_at AS transcriptFetchedAt
      FROM youtube_videos yv
      LEFT JOIN content_versions cv ON cv.id = yv.current_version_id
      WHERE yv.video_id IN (SELECT video_id FROM source_video_memberships WHERE source_key = ?)
      ${videoId === undefined ? "" : "AND yv.video_id = ?"}
      ${approvedLimit === undefined ? "" : "AND yv.status = 'processed' AND cv.id IS NOT NULL"}
      ORDER BY
        yv.published_at DESC,
        yv.discovered_at DESC,
        yv.video_id ASC
      ${approvedLimit === undefined ? "" : "LIMIT ?"}
      `,
      )
      .all(
        ...(videoId === undefined ? [sourceKey, sourceKey] : [sourceKey, sourceKey, videoId]),
        ...(approvedLimit === undefined ? [] : [approvedLimit]),
      ) as unknown as Array<
      Omit<SourceVideo, "claimCount" | "sourceStatements"> & {
        resultJson: string | null;
        transcriptSegmentsJson: string | null;
      }
    >;

    return rows.map(({ resultJson, transcriptSegmentsJson, ...row }) => {
      const sourceStatements = readSourceStatements(resultJson ?? transcriptSegmentsJson);
      return {
        ...row,
        claimCount: sourceStatements.length,
        sourceStatements,
      };
    });
  }

  *compareVideos(sourceKeys: readonly string[]): Iterable<CompareVideo> {
    const rows = this.database().prepare(`
      WITH selected_videos AS (
        SELECT membership.video_id, json_group_array(DISTINCT membership.source_key) AS sourceKeysJson
        FROM json_each(?) AS selected
        JOIN source_video_memberships AS membership ON membership.source_key = selected.value
        GROUP BY membership.video_id
      )
      SELECT video.video_id AS videoId, video.title, video.url,
        version.id AS versionId, version.result_json AS resultJson, selected_videos.sourceKeysJson
      FROM selected_videos
      JOIN youtube_videos AS video ON video.video_id = selected_videos.video_id
      JOIN content_versions AS version ON version.id = video.current_version_id AND version.video_id = video.video_id
      WHERE video.status = 'processed'
      ORDER BY video.published_at DESC, video.video_id
    `).iterate(JSON.stringify(sourceKeys)) as unknown as Iterable<Omit<CompareVideo, "sourceKeys" | "sourceStatements"> & {
      resultJson: string; sourceKeysJson: string;
    }>;
    for (const { resultJson, sourceKeysJson, ...video } of rows) {
      yield { ...video, sourceKeys: JSON.parse(sourceKeysJson), sourceStatements: readSourceStatements(resultJson) };
    }
  }

  async listQuizTopics(sourceKey: string): Promise<QuizTopic[]> {
    return this.database()
      .prepare(
        `SELECT video_id AS videoId, title, published_at AS publishedAt
         FROM youtube_videos
         WHERE video_id IN (SELECT video_id FROM source_video_memberships WHERE source_key = ?)
           AND status = 'processed' AND current_version_id IS NOT NULL
         ORDER BY published_at DESC, discovered_at DESC, video_id`,
      )
      .all(sourceKey) as QuizTopic[];
  }

  async getLatestQuizPercentage(
    sourceKey: string,
    videoId: string,
    versionId: number,
  ): Promise<number | null> {
    const video = this.database().prepare(
      `SELECT ${latestQuizPercentageSql} AS percentage
       FROM youtube_videos yv WHERE yv.video_id = ? AND yv.current_version_id = ?`,
    ).get(sourceKey, videoId, versionId) as { percentage: number | null } | undefined;
    return video?.percentage ?? null;
  }

  async listQuizAnalysisTopics(): Promise<QuizAnalysisTopic[]> {
    return this.quizAnalysisTopics();
  }

  async getTrackerOverview(now = new Date()): Promise<TrackerOverview> {
    const db = this.database();
    const totals: TrackerCounts = { sessions: 0, discovered: 0, reviewed: 0, quizzes: 0 };
    const days: TrackerDay[] = Array.from({ length: 30 }, (_, index) => ({
      ...totals,
      date: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 29 + index))
        .toISOString().slice(0, 10),
    }));
    const daysByDate = new Map(days.map((day) => [day.date, day]));
    const activity = db.prepare(
      `WITH videos AS (${trackerLibrarySql}), events AS (
         SELECT 'discovered' AS metric, discovered_at AS timestamp FROM videos
         UNION ALL
         SELECT 'reviewed', MIN(cv.created_at)
           FROM content_versions cv JOIN videos v USING (video_id)
           WHERE cv.status = 'processed'
           GROUP BY cv.video_id
         UNION ALL
         SELECT 'quizzes', q.completed_at FROM quiz_attempts q JOIN videos v USING (video_id)
           WHERE q.completed_at IS NOT NULL
       )
       SELECT metric, CASE WHEN timestamp >= ? THEN DATE(timestamp) END AS date, COUNT(*) AS total
       FROM events GROUP BY metric, date`,
    ).all(days[0].date) as unknown as Array<{
      metric: keyof TrackerCounts;
      date: string | null;
      total: number;
    }>;

    for (const { metric, date, total } of activity) {
      totals[metric] += total;
      const day = date === null ? undefined : daysByDate.get(date);
      if (day) day[metric] = total;
    }

    const library = db.prepare(
      `SELECT (SELECT COUNT(*) FROM source_accounts) AS sources,
              COUNT(CASE WHEN status = 'discovered' THEN 1 END) AS discovered,
              COUNT(CASE WHEN status = 'needs-review' THEN 1 END) AS needsReview,
              COUNT(CASE WHEN status = 'processed' THEN 1 END) AS processed,
              COUNT(CASE WHEN status = 'skipped' THEN 1 END) AS skipped,
              COUNT(CASE WHEN status = 'processing' THEN 1 END) AS processing,
              COUNT(CASE WHEN status = 'failed' THEN 1 END) AS failed
       FROM (${trackerLibrarySql})`,
    ).get() as unknown as TrackerOverview["library"];
    const { priorBrowserVisits } = db.prepare(
      "SELECT COUNT(*) AS priorBrowserVisits FROM tracker_sessions",
    ).get() as { priorBrowserVisits: number };
    return { totals, days, priorBrowserVisits, library: { ...library } };
  }

  private quizAnalysisTopics(scope?: { sourceKey: string; videoId: string }): QuizAnalysisTopic[] {
    const rows = this.database().prepare(
      `WITH completed AS (
         SELECT q.source_key, q.video_id, q.version_id, q.topic_title, q.completed_at,
                ${quizPercentageSql} AS percentage,
                COUNT(*) OVER topic AS attemptCount,
                ROW_NUMBER() OVER (topic ORDER BY q.completed_at DESC, q.rowid DESC) AS rank
         FROM quiz_attempts q
         WHERE q.completed_at IS NOT NULL
           ${scope ? "AND q.source_key = ? AND q.video_id = ?" : ""}
         WINDOW topic AS (PARTITION BY q.source_key, q.video_id)
       )
       SELECT q.source_key AS sourceKey, q.video_id AS videoId, q.version_id AS versionId,
              COALESCE(NULLIF(s.display_name, ''), NULLIF(LTRIM(s.handle, '@'), ''), s.external_id) AS sourceName,
              COALESCE(q.topic_title, v.title) AS title, v.url, q.completed_at AS completedAt,
              q.percentage AS latestPercentage, q.attemptCount,
              CASE WHEN v.status = 'processed' AND v.current_version_id = q.version_id THEN 1 ELSE 0 END AS canRetake
       FROM completed q
       JOIN source_accounts s ON s.source_key = q.source_key
       JOIN youtube_videos v ON v.video_id = q.video_id
       WHERE q.rank = 1
       ORDER BY q.completed_at DESC, q.source_key, q.video_id`,
    ).all(...(scope ? [scope.sourceKey, scope.videoId] : [])) as unknown as Array<
      Omit<QuizAnalysisTopic, "canRetake"> & { canRetake: number }
    >;
    return rows.map((row) => ({ ...row, canRetake: row.canRetake === 1 }));
  }

  async getQuizAnalysis(sourceKey: string, videoId: string): Promise<QuizAnalysis | null> {
    const [topic] = this.quizAnalysisTopics({ sourceKey, videoId });
    if (!topic) return null;

    const db = this.database();
    const attempts = db.prepare(
      `SELECT q.id AS attemptId, q.version_id AS versionId, q.completed_at AS completedAt,
              q.correct_count AS correctCount, q.question_count AS questionCount, ${quizPercentageSql} AS percentage
       FROM quiz_attempts q
       WHERE q.source_key = ? AND q.video_id = ? AND q.completed_at IS NOT NULL
       ORDER BY q.completed_at DESC, q.rowid DESC`,
    ).all(sourceKey, videoId) as unknown as QuizAnalysisAttempt[];
    const snapshot = db.prepare(
      `SELECT questions_json AS questionsJson, selected_options_json AS answersJson
       FROM quiz_attempts WHERE id = ?`,
    ).get(attempts[0].attemptId) as { questionsJson: string; answersJson: string };
    const questions = JSON.parse(snapshot.questionsJson) as SourceQuiz["questions"];
    const answers = JSON.parse(snapshot.answersJson) as number[];
    const missedQuestions: QuizAnalysis["missedQuestions"] = [];

    for (const [index, question] of questions.entries()) {
      const selectedAnswer = question.options[answers[index]];
      if (selectedAnswer !== question.correctAnswer) {
        const { prompt, correctAnswer, evidence } = question;
        missedQuestions.push({ prompt, correctAnswer, evidence, selectedAnswer });
      }
    }
    return { topic, attempts, missedQuestions };
  }

  async startQuizAttempt(quiz: SourceQuiz): Promise<string | null> {
    const attemptId = randomUUID();
    const result = this.database().prepare(
      `INSERT INTO quiz_attempts (
         id, source_key, video_id, version_id, topic_title, questions_json, question_count, started_at
       )
       SELECT ?, m.source_key, v.video_id, cv.id, v.title, ?, ?, ?
       FROM youtube_videos v
       JOIN content_versions cv ON cv.id = v.current_version_id AND cv.video_id = v.video_id
       JOIN source_video_memberships m ON m.video_id = v.video_id
       JOIN source_accounts s ON s.source_key = m.source_key
       WHERE v.video_id = ? AND m.source_key = ? AND cv.id = ? AND v.status = 'processed'
       LIMIT 1`,
    ).run(
      attemptId,
      JSON.stringify(quiz.questions),
      quiz.questions.length,
      new Date().toISOString(),
      quiz.topic.videoId,
      quiz.sourceKey,
      quiz.versionId,
    );
    return result.changes === 1 ? attemptId : null;
  }

  async completeQuizAttempt(
    sourceKey: string,
    videoId: string,
    attemptId: string,
    selectedOptions: number[],
  ): Promise<{ status: "saved"; result: QuizResult } | { status: "not-found" } | { status: "invalid" }> {
    interface SavedAttempt {
      questionsJson: string;
      answersJson: string | null;
      correctCount: number | null;
      completedAt: string | null;
    }

    const db = this.database();
    const findAttempt = db.prepare(
      `SELECT questions_json AS questionsJson, selected_options_json AS answersJson,
              correct_count AS correctCount, completed_at AS completedAt
       FROM quiz_attempts WHERE id = ? AND source_key = ? AND video_id = ?`,
    );
    let attempt = findAttempt.get(attemptId, sourceKey, videoId) as SavedAttempt | undefined;
    if (!attempt) return { status: "not-found" };

    const questions = JSON.parse(attempt.questionsJson) as SourceQuiz["questions"];
    if (attempt.completedAt === null) {
      const valid = selectedOptions.length === questions.length && questions.every(
        (question, index) => Number.isInteger(selectedOptions[index]) &&
          selectedOptions[index] >= 0 && selectedOptions[index] < question.options.length,
      );
      if (!valid) return { status: "invalid" };

      const correctCount = questions.filter(
        (question, index) => question.options[selectedOptions[index]] === question.correctAnswer,
      ).length;
      db.prepare(
        `UPDATE quiz_attempts SET selected_options_json = ?, correct_count = ?, completed_at = ?
         WHERE id = ? AND completed_at IS NULL`,
      ).run(JSON.stringify(selectedOptions), correctCount, new Date().toISOString(), attemptId);

      attempt = findAttempt.get(attemptId, sourceKey, videoId) as SavedAttempt | undefined;
    }

    if (!attempt || attempt.completedAt === null || attempt.correctCount === null || attempt.answersJson === null) {
      return { status: "not-found" };
    }
    return {
      status: "saved",
      result: {
        attemptId,
        correctCount: attempt.correctCount,
        questionCount: questions.length,
        completedAt: attempt.completedAt,
        selectedOptions: JSON.parse(attempt.answersJson) as number[],
        questions,
      },
    };
  }

  async listReviewQueue(): Promise<ReviewQueue> {
    const db = this.database();
    const sources = db.prepare(
      `SELECT source_key AS sourceKey,
         COALESCE(NULLIF(display_name, ''), NULLIF(LTRIM(handle, '@'), ''), external_id) AS name
       FROM source_accounts
       ORDER BY name COLLATE NOCASE, source_key`,
    ).all() as ReviewQueue["sources"];
    const rows = db.prepare(
      `SELECT
         yv.video_id AS videoId,
         yv.title,
         yv.url,
         yv.published_at AS publishedAt,
         yv.status,
         yv.current_version_id AS currentVersionId,
         yv.transcript_fetch_status AS transcriptFetchStatus,
         m.source_key AS sourceKey
       FROM youtube_videos yv
       JOIN source_video_memberships m ON m.video_id = yv.video_id
       JOIN source_accounts sa ON sa.source_key = m.source_key
       WHERE yv.status IN ('needs-review', 'skipped')
       ORDER BY yv.published_at DESC, yv.discovered_at DESC, yv.video_id, m.source_key`,
    ).all() as Array<Omit<ReviewQueueVideo, "sourceKeys"> & { sourceKey: string }>;

    const videos = new Map<string, ReviewQueueVideo>();
    for (const { sourceKey, ...row } of rows) {
      const video = videos.get(row.videoId);
      if (video) {
        video.sourceKeys.push(sourceKey);
      } else {
        videos.set(row.videoId, { ...row, sourceKeys: [sourceKey] });
      }
    }
    return { sources, videos: [...videos.values()] };
  }

  async listAskSuggestionSources(): Promise<AskSuggestionSource[]> {
    const rows = this.database().prepare(
      `SELECT
         COALESCE(NULLIF(TRIM(s.display_name), ''), NULLIF(LTRIM(s.handle, '@'), '')) AS name,
         (
           SELECT json_group_array(recent.title)
           FROM (
             SELECT TRIM(v.title) AS title
             FROM source_video_memberships m
             JOIN youtube_videos v ON v.video_id = m.video_id
             WHERE m.source_key = s.source_key
               AND v.status IS NOT 'skipped' AND TRIM(v.title) <> ''
             ORDER BY v.published_at DESC, v.discovered_at DESC, v.video_id
             LIMIT 16
           ) recent
         ) AS titlesJson
       FROM source_accounts s
       WHERE NOT EXISTS (
         SELECT 1 FROM source_video_memberships WHERE source_key = s.source_key
       ) OR EXISTS (
         SELECT 1 FROM source_video_memberships m
         JOIN youtube_videos v ON v.video_id = m.video_id
         WHERE m.source_key = s.source_key AND v.status IS NOT 'skipped'
       )
       ORDER BY s.updated_at DESC, s.source_key`,
    ).all() as Array<{ name: string | null; titlesJson: string }>;

    return rows.map(({ name, titlesJson }) => ({ name, titles: JSON.parse(titlesJson) as string[] }));
  }

  async getTranscriptFetch(
    videoId: string,
    sourceKey: string,
  ): Promise<StoredTranscriptFetch | null> {
    const db = this.database();
    const owner = this.videoOwner(db, videoId, sourceKey);
    const row = db
      .prepare(
        `SELECT transcript_fetch_status AS status, status AS videoStatus,
         current_version_id AS currentVersionId
       FROM youtube_videos WHERE video_id = ? AND source_key = ?`,
      )
      .get(videoId, owner) as StoredTranscriptFetch | undefined;

    return row ?? null;
  }

  async saveTranscriptFetch(
    videoId: string,
    sourceKey: string,
    input: SaveTranscriptFetchInput,
  ): Promise<boolean> {
    const fetchedAt = new Date().toISOString();
    const available = input.status === "available" && input.segments.length > 0;
    const db = this.database();
    const owner = this.videoOwner(db, videoId, sourceKey);
    const result = db
      .prepare(
        `UPDATE youtube_videos
       SET transcript_fetch_status = ?,
           transcript_language = ?,
           transcript_provider = ?,
           transcript_segments_json = ?,
           transcript_fetched_at = ?,
           status = CASE
             WHEN ? = 1 AND status IN ('discovered', 'failed') THEN 'needs-review'
             ELSE status
           END
       WHERE video_id = ? AND source_key = ?
         AND current_version_id IS NULL
         AND status IN ('discovered', 'needs-review', 'failed')
         AND (
           transcript_fetch_status IS NULL
           OR transcript_fetch_status = 'failed'
           OR (? = 1 AND transcript_fetch_status = 'unavailable')
         )`,
      )
      .run(
        input.status,
        input.language,
        input.provider,
        available ? JSON.stringify(input.segments) : null,
        fetchedAt,
        available ? 1 : 0,
        videoId,
        owner,
        available ? 1 : 0,
      );

    return result.changes === 1;
  }

  async claimVideo(videoId: string, sourceKey: string): Promise<boolean> {
    const result = this.database()
      .prepare(
        `
      UPDATE youtube_videos
      SET source_key = ?
      WHERE video_id = ?
        AND source_key IS NULL
      `,
      )
      .run(sourceKey, videoId);

    return result.changes > 0;
  }

  async upsertVideo(
    sourceKey: string,
    video: YouTubeRecentVideo,
  ): Promise<void> {
    this.database()
      .prepare(
        `
      INSERT INTO youtube_videos (
        source_key,
        video_id,
        title,
        url,
        published_at,
        discovered_at,
        status
      )
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(video_id) DO UPDATE SET
        title = excluded.title,
        url = excluded.url,
        published_at = excluded.published_at,
        discovered_at = excluded.discovered_at,
        status = excluded.status
      `,
      )
      .run(
        sourceKey,
        video.videoId,
        video.title,
        video.url,
        video.publishedAt,
        video.discoveredAt ?? null,
        video.status ?? null,
      );
  }

  async close(): Promise<void> {
    if (!this.db) {
      return;
    }

    this.db.close();
    this.db = null;
  }

  private database(): DatabaseSync {
    if (this.db) {
      return this.db;
    }

    const directory = dirname(this.filePath);

    mkdirSync(directory, {
      recursive: true,
    });

    this.db = new DatabaseSync(this.filePath);

    this.initializeSchema();

    return this.db;
  }

  private initializeSchema(): void {
    if (!this.db) {
      throw new Error("Database must be opened before initializing schema.");
    }

    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS source_accounts (
        source_key TEXT PRIMARY KEY,
        platform TEXT NOT NULL,
        source_type TEXT NOT NULL,
        external_id TEXT NOT NULL,
        url TEXT NOT NULL,
        handle TEXT,
        status TEXT NOT NULL,
        last_checked_at TEXT,
        last_successful_sync_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS
        idx_source_accounts_external_id
        ON source_accounts(platform, external_id);

      CREATE INDEX IF NOT EXISTS
        idx_source_accounts_handle
        ON source_accounts(platform, handle);
    `);

    this.migrateYouTubeVideos();

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS tracker_sessions (
        id TEXT PRIMARY KEY NOT NULL,
        started_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS source_categories (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        name_key TEXT NOT NULL UNIQUE
      ) STRICT;
      CREATE TABLE IF NOT EXISTS source_category_memberships (
        source_key TEXT NOT NULL REFERENCES source_accounts(source_key) ON DELETE CASCADE,
        category_id INTEGER NOT NULL REFERENCES source_categories(id) ON DELETE CASCADE,
        PRIMARY KEY (source_key, category_id)
      ) STRICT;
      CREATE INDEX IF NOT EXISTS idx_source_category_memberships_category
        ON source_category_memberships(category_id);
      CREATE TABLE IF NOT EXISTS source_dimension_memberships (
        source_key TEXT NOT NULL REFERENCES source_accounts(source_key) ON DELETE CASCADE,
        dimension_id INTEGER NOT NULL,
        PRIMARY KEY (source_key, dimension_id)
      ) STRICT;
      CREATE INDEX IF NOT EXISTS idx_source_dimension_memberships_dimension
        ON source_dimension_memberships(dimension_id);
      CREATE TABLE IF NOT EXISTS source_video_links (
        source_key TEXT NOT NULL,
        video_id TEXT NOT NULL REFERENCES youtube_videos(video_id) ON DELETE CASCADE,
        PRIMARY KEY (source_key, video_id)
      );
      CREATE INDEX IF NOT EXISTS idx_source_video_links_video ON source_video_links(video_id);
      CREATE VIEW IF NOT EXISTS source_video_memberships AS
        SELECT source_key, video_id FROM youtube_videos WHERE source_key IS NOT NULL
        UNION ALL
        SELECT source_key, video_id FROM source_video_links;

      CREATE TABLE IF NOT EXISTS video_processing_attempts (
        id INTEGER PRIMARY KEY,
        video_id TEXT NOT NULL,
        source_key TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('processing', 'processed', 'unchanged', 'failed')),
        started_at TEXT NOT NULL,
        finished_at TEXT,
        result_json TEXT,
        error TEXT,
        content_version_id INTEGER
      );
      CREATE TABLE IF NOT EXISTS content_versions (
        id INTEGER PRIMARY KEY,
        video_id TEXT NOT NULL,
        source_key TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        provider TEXT NOT NULL,
        processor_version TEXT NOT NULL,
        result_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        status TEXT NOT NULL,
        UNIQUE(video_id, content_hash)
      );
      CREATE TABLE IF NOT EXISTS quiz_attempts (
        id TEXT PRIMARY KEY NOT NULL,
        source_key TEXT NOT NULL REFERENCES source_accounts(source_key) ON DELETE CASCADE,
        video_id TEXT NOT NULL REFERENCES youtube_videos(video_id) ON DELETE CASCADE,
        version_id INTEGER NOT NULL REFERENCES content_versions(id) ON DELETE CASCADE,
        topic_title TEXT,
        questions_json TEXT NOT NULL,
        question_count INTEGER NOT NULL CHECK(question_count BETWEEN 2 AND 5),
        started_at TEXT NOT NULL,
        selected_options_json TEXT,
        correct_count INTEGER CHECK(correct_count BETWEEN 0 AND question_count),
        completed_at TEXT,
        CHECK (
          (completed_at IS NULL AND selected_options_json IS NULL AND correct_count IS NULL) OR
          (completed_at IS NOT NULL AND selected_options_json IS NOT NULL AND correct_count IS NOT NULL)
        )
      );
      CREATE INDEX IF NOT EXISTS idx_quiz_attempts_source_history
        ON quiz_attempts(source_key, completed_at);
      CREATE INDEX IF NOT EXISTS idx_quiz_attempts_video ON quiz_attempts(video_id);
      CREATE INDEX IF NOT EXISTS idx_quiz_attempts_version ON quiz_attempts(version_id);
      CREATE INDEX IF NOT EXISTS idx_quiz_attempts_latest_score
        ON quiz_attempts(source_key, video_id, version_id, completed_at DESC)
        WHERE completed_at IS NOT NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_video_processing_active
        ON video_processing_attempts(video_id) WHERE status = 'processing';
      CREATE INDEX IF NOT EXISTS idx_video_processing_history
        ON video_processing_attempts(video_id, source_key, id);
    `);

    const sourceColumns = this.db
      .prepare("PRAGMA table_info(source_accounts)")
      .all();
    for (const name of ["display_name", "profile_json", "history_cursor"]) {
      if (!sourceColumns.some((column) => column.name === name)) {
        this.db.exec(`ALTER TABLE source_accounts ADD COLUMN ${name} TEXT`);
      }
    }
    this.migrateProcessingSchema();
    this.recoverInterruptedProcessing();

    this.db.exec(`
      CREATE INDEX IF NOT EXISTS
        idx_youtube_videos_published_at
        ON youtube_videos(published_at);

      CREATE INDEX IF NOT EXISTS
        idx_youtube_videos_source_key
        ON youtube_videos(source_key);
    `);
  }

  private migrateProcessingSchema(): void {
    if (!this.db) return;
    const videoColumns = this.db
      .prepare("PRAGMA table_info(youtube_videos)")
      .all() as unknown as Array<{ name: string }>;
    if (!videoColumns.some((column) => column.name === "current_version_id")) {
      this.db.exec(
        "ALTER TABLE youtube_videos ADD COLUMN current_version_id INTEGER",
      );
    }
    const transcriptColumns = [
      ["transcript_fetch_status", "TEXT"],
      ["transcript_language", "TEXT"],
      ["transcript_provider", "TEXT"],
      ["transcript_segments_json", "TEXT"],
      ["transcript_fetched_at", "TEXT"],
    ] as const;
    for (const [name, type] of transcriptColumns) {
      if (!videoColumns.some((column) => column.name === name)) {
        this.db.exec(`ALTER TABLE youtube_videos ADD COLUMN ${name} ${type}`);
      }
    }
    const attemptColumns = this.db
      .prepare("PRAGMA table_info(video_processing_attempts)")
      .all() as unknown as Array<{ name: string }>;
    if (
      !attemptColumns.some((column) => column.name === "content_version_id")
    ) {
      this.db.exec(
        "ALTER TABLE video_processing_attempts ADD COLUMN content_version_id INTEGER",
      );
    }
  }

  private recoverInterruptedProcessing(): void {
    if (!this.db) return;
    const cutoff = new Date(Date.now() - 15 * 60 * 1000).toISOString();
    const finishedAt = new Date().toISOString();
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db
        .prepare(
          `UPDATE youtube_videos AS yv SET status = 'failed'
        WHERE status = 'processing' AND EXISTS (
          SELECT 1 FROM video_processing_attempts AS attempt
          WHERE attempt.video_id = yv.video_id
            AND attempt.source_key = yv.source_key
            AND attempt.status = 'processing'
            AND attempt.started_at < ?
        )`,
        )
        .run(cutoff);
      this.db
        .prepare(
          `UPDATE video_processing_attempts
        SET status = 'failed', finished_at = ?,
          error = 'Processing was interrupted before completion. It can be retried.'
        WHERE status = 'processing' AND started_at < ?`,
        )
        .run(finishedAt, cutoff);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  private migrateYouTubeVideos(): void {
    if (!this.db) {
      throw new Error("Database must be opened before migration.");
    }

    const columns = this.db
      .prepare(
        `
        PRAGMA table_info(youtube_videos)
      `,
      )
      .all() as unknown as Array<{
      name: string;
    }>;

    /*
     * Fresh database.
     */
    if (columns.length === 0) {
      this.db.exec(`
        CREATE TABLE youtube_videos (
          source_key TEXT,
          video_id TEXT PRIMARY KEY,
          title TEXT,
          url TEXT NOT NULL,
          published_at TEXT,
          discovered_at TEXT,
          status TEXT
        );
      `);

      return;
    }

    /*
     * Existing database already has source ownership.
     */
    const hasSourceKey = columns.some((column) => column.name === "source_key");

    if (hasSourceKey) {
      return;
    }

    /*
     * Existing database from the old schema.
     *
     * Preserve all existing videos.
     *
     * source_key remains NULL because the legacy database
     * does not contain enough information to determine which
     * source originally discovered each video.
     */
    this.db.exec(`
      ALTER TABLE youtube_videos
      RENAME TO youtube_videos_legacy;

      CREATE TABLE youtube_videos (
        source_key TEXT,
        video_id TEXT PRIMARY KEY,
        title TEXT,
        url TEXT NOT NULL,
        published_at TEXT,
        discovered_at TEXT,
        status TEXT
      );

      INSERT INTO youtube_videos (
        source_key,
        video_id,
        title,
        url,
        published_at,
        discovered_at,
        status
      )
      SELECT
        NULL,
        video_id,
        title,
        url,
        published_at,
        discovered_at,
        status
      FROM youtube_videos_legacy;

      DROP TABLE youtube_videos_legacy;
    `);
  }
}

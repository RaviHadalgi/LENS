import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { ComparePassage } from "../models/compare.model";
import { readSourceStatements } from "./source-statements";

const maxPassageChars = 900;
const versionsPerBatch = 16;
const sentenceBoundaries = new Intl.Segmenter("en", { granularity: "sentence" });
const stopWords = new Set(
  "a an and are as at be been but by can could did do does for from had has have how i in is it its just me might my of on or our please say says should so tell than that the their them then there these they this those to up us use was we were what when where which who why will with would you your".split(" "),
);

const eligibleVideos = `
  WITH memberships AS (
    SELECT m.video_id, json_group_array(DISTINCT m.source_key) AS sourceKeysJson
    FROM json_each(?) AS selected
    JOIN source_video_memberships m ON m.source_key = selected.value
    JOIN source_accounts s ON s.source_key = m.source_key
    GROUP BY m.video_id
  ), eligible AS (
    SELECT v.video_id, v.title, v.url, v.current_version_id AS versionId, m.sourceKeysJson
    FROM memberships m JOIN youtube_videos v ON v.video_id = m.video_id
    JOIN content_versions c ON c.id = v.current_version_id AND c.video_id = v.video_id
    WHERE v.status = 'processed' AND c.status = 'processed'
  )
`;

const passageColumns = `
  doc.ref || ':' || p.ordinal AS id, p.body AS text, e.title, e.url, e.versionId,
  p.start_seconds AS startSeconds, p.end_seconds AS endSeconds, e.sourceKeysJson
`;
const eligiblePassages = `
  JOIN knowledge_versions doc ON doc.ref = p.version_ref
  JOIN eligible e ON e.versionId = doc.version_id
`;

export type KnowledgeOutcome = "matches" | "related" | "no-match" | "no-transcripts" | "needs-context" | "evidence-changed";
type PassageRow = Omit<ComparePassage, "sourceKeys"> & { sourceKeysJson: string };

export interface KnowledgeMatches {
  outcome: KnowledgeOutcome;
  indexing: boolean;
  passages: ComparePassage[];
  sourceKeysWithTranscripts: string[];
}

function* chunks(text: string): Iterable<string> {
  let start = 0;
  let end = 0;
  for (const sentence of sentenceBoundaries.segment(text)) {
    const next = sentence.index + sentence.segment.length;
    if (next - start > maxPassageChars && end > start) {
      yield text.slice(start, end).trim();
      start = end;
    }
    while (next - start > maxPassageChars) {
      const lastSpace = text.lastIndexOf(" ", start + maxPassageChars);
      const split = lastSpace > start + maxPassageChars / 2 ? lastSpace : start + maxPassageChars;
      yield text.slice(start, split).trim();
      start = split;
    }
    end = next;
  }
  if (end > start) yield text.slice(start, end).trim();
}

function asPassage({ sourceKeysJson, ...row }: PassageRow): ComparePassage {
  return { ...row, sourceKeys: JSON.parse(sourceKeysJson) as string[] };
}

export class KnowledgeIndex {
  constructor(private readonly db: DatabaseSync) {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS knowledge_versions (
        ref TEXT PRIMARY KEY NOT NULL,
        version_id INTEGER NOT NULL UNIQUE REFERENCES content_versions(id) ON DELETE CASCADE
      ) STRICT;
      CREATE TABLE IF NOT EXISTS knowledge_passages (
        id INTEGER PRIMARY KEY,
        version_ref TEXT NOT NULL REFERENCES knowledge_versions(ref) ON DELETE CASCADE,
        ordinal INTEGER NOT NULL,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        start_seconds REAL,
        end_seconds REAL,
        UNIQUE(version_ref, ordinal)
      ) STRICT;
      CREATE VIRTUAL TABLE IF NOT EXISTS knowledge_passages_fts USING fts5(
        title, body, content='knowledge_passages', content_rowid='id', tokenize='porter unicode61'
      );
      CREATE TRIGGER IF NOT EXISTS index_knowledge_passage AFTER INSERT ON knowledge_passages BEGIN
        INSERT INTO knowledge_passages_fts(rowid, title, body) VALUES (new.id, new.title, new.body);
      END;
      CREATE TRIGGER IF NOT EXISTS prune_knowledge_passage AFTER DELETE ON knowledge_passages BEGIN
        INSERT INTO knowledge_passages_fts(knowledge_passages_fts, rowid, title, body)
        VALUES ('delete', old.id, old.title, old.body);
      END;
    `);
  }

  search(question: string, sourceKeys: readonly string[], versionIds?: readonly number[]): KnowledgeMatches {
    const scope = JSON.stringify(sourceKeys);
    const indexing = versionIds === undefined && this.indexBatch(scope);
    const sourceKeysWithTranscripts = this.coveredSources(scope);
    const words = question.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*/gu) ?? [];
    const query = [...new Set(words.filter((word) => !stopWords.has(word)))].slice(0, 24).map((term) => `"${term}"`);
    const matches = query.length ? this.match(scope, query.join(" AND "), versionIds) : [];
    if (matches.length) return { outcome: "matches", indexing, passages: matches, sourceKeysWithTranscripts };
    const related = query.length > 1 ? this.match(scope, query.join(" OR "), versionIds) : [];
    return {
      outcome: related.length ? "related" : sourceKeysWithTranscripts.length || indexing ? "no-match" : "no-transcripts",
      indexing, passages: related, sourceKeysWithTranscripts,
    };
  }

  restore(sourceKeys: readonly string[], passageIds: readonly string[]): {
    passages: ComparePassage[];
    sourceKeysWithTranscripts: string[];
  } {
    const scope = JSON.stringify(sourceKeys);
    const passages = this.db.prepare(`
      ${eligibleVideos}
      SELECT ${passageColumns}
      FROM json_each(?) requested
      JOIN knowledge_passages p ON p.version_ref = substr(requested.value, 1, 36)
        AND p.ordinal = CAST(substr(requested.value, 38) AS INTEGER)
      ${eligiblePassages}
      WHERE doc.ref || ':' || p.ordinal = requested.value
      ORDER BY requested.key
    `).all(scope, JSON.stringify(passageIds)) as unknown as PassageRow[];
    return { passages: passages.map(asPassage), sourceKeysWithTranscripts: this.coveredSources(scope) };
  }

  private indexBatch(scope: string): boolean {
    const pendingSql = `
      ${eligibleVideos}
      SELECT e.versionId, e.title, v.result_json AS resultJson
      FROM eligible e JOIN content_versions v ON v.id = e.versionId
      LEFT JOIN knowledge_versions doc ON doc.version_id = e.versionId
      WHERE doc.ref IS NULL
      ORDER BY e.versionId DESC LIMIT ?
    `;
    if (!this.db.prepare(pendingSql).get(scope, 1)) return false;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const pending = this.db.prepare(pendingSql).all(scope, versionsPerBatch + 1) as unknown as Array<{
        versionId: number; title: string | null; resultJson: string;
      }>;
      const addVersion = this.db.prepare("INSERT INTO knowledge_versions (ref, version_id) VALUES (?, ?)");
      const addPassage = this.db.prepare(`
        INSERT INTO knowledge_passages (version_ref, ordinal, title, body, start_seconds, end_seconds)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      for (const version of pending.slice(0, versionsPerBatch)) {
        const ref = randomUUID();
        addVersion.run(ref, version.versionId);
        let ordinal = 0;
        for (const statement of readSourceStatements(version.resultJson)) {
          for (const text of chunks(statement.text)) {
            if (text) addPassage.run(ref, ++ordinal, version.title ?? "", text, statement.startSeconds, statement.endSeconds);
          }
        }
      }
      this.db.exec("COMMIT");
      return pending.length > versionsPerBatch;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  private coveredSources(scope: string): string[] {
    const rows = this.db.prepare(`
      ${eligibleVideos}
      SELECT DISTINCT member.value AS sourceKey
      FROM eligible e JOIN json_each(e.sourceKeysJson) member
      JOIN knowledge_versions doc ON doc.version_id = e.versionId
      WHERE EXISTS (SELECT 1 FROM knowledge_passages p WHERE p.version_ref = doc.ref)
    `).all(scope) as Array<{ sourceKey: string }>;
    return rows.map(({ sourceKey }) => sourceKey);
  }

  private match(scope: string, query: string, versionIds?: readonly number[]): ComparePassage[] {
    const versionFilter = versionIds === undefined ? "" : "AND e.versionId IN (SELECT value FROM json_each(?))";
    const params = versionIds === undefined ? [scope, query] : [scope, query, JSON.stringify(versionIds)];
    const rows = this.db.prepare(`
      ${eligibleVideos}
      SELECT ${passageColumns}
      FROM knowledge_passages_fts JOIN knowledge_passages p ON p.id = knowledge_passages_fts.rowid
      ${eligiblePassages}
      WHERE knowledge_passages_fts MATCH ? ${versionFilter}
      ORDER BY bm25(knowledge_passages_fts, 1.5, 1.0), p.id
      LIMIT 40
    `).all(...params) as unknown as PassageRow[];
    const results: ComparePassage[] = [];
    const seen = new Set<string>();
    const covered = new Set<string>();
    const passages = rows.map(asPassage);
    // Give each matching source a chance to appear before adding more from the same source.
    for (const passage of [...passages.filter((passage) => {
      if (passage.sourceKeys.every((key) => covered.has(key))) return false;
      passage.sourceKeys.forEach((key) => covered.add(key));
      return true;
    }), ...passages]) {
      const key = `${passage.versionId}: ${passage.text}`;
      if (seen.has(key)) continue;
      seen.add(key);
      results.push(passage);
      if (results.length === 6) break;
    }
    return results;
  }
}

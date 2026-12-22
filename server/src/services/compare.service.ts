import type { CompareAnswer, ComparePassage, CompareVideo } from "../models/compare.model";
import type { SourceAccount } from "./youtube-sync.store";

const stopWords = new Set(
  "a an and are as at be been best but by can compare could did do does for from had has have how i in is it its me more most of on or our say says should show source sources tell than that the their them these they this those to up use was way were what when where which who why will with would you your".split(" "),
);
const sentences = new Intl.Segmenter(undefined, { granularity: "sentence" });

function terms(text: string): Set<string> {
  const words = text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*/gu) ?? [];
  return new Set(words.filter((word) => !stopWords.has(word)).map((word) =>
    /^[a-z]{3,}ies$/.test(word) ? word.slice(0, -3) + "y" :
      /^[a-z]{4,}[^siu]s$/.test(word) ? word.slice(0, -1) : word,
  ));
}

function* excerpts(text: string): Iterable<string> {
  for (const { segment } of sentences.segment(text)) {
    let remaining = segment.trim();
    while (remaining.length > 420) {
      const boundary = remaining.lastIndexOf(" ", 420);
      const end = boundary > 200 ? boundary : 420;
      yield remaining.slice(0, end).trimEnd();
      remaining = remaining.slice(end).trimStart();
    }
    if (remaining) yield remaining;
  }
}

type RankedPassage = { passage: ComparePassage; score: number };
const byScore = (a: RankedPassage, b: RankedPassage) => b.score - a.score;

function keepBest(ranked: RankedPassage[], candidate: RankedPassage): void {
  const duplicate = ranked.findIndex(({ passage }) => passage.text === candidate.passage.text);
  if (duplicate >= 0) {
    if (ranked[duplicate].score >= candidate.score) return;
    ranked.splice(duplicate, 1);
  }
  ranked.push(candidate);
  ranked.sort(byScore);
  if (ranked.length > 3) ranked.pop();
}

export function compareSources(
  question: string, selected: readonly SourceAccount[], videos: Iterable<CompareVideo>,
): CompareAnswer {
  const questionTerms = terms(question);
  const sources = selected.map((source) => ({
    sourceKey: source.sourceKey,
    name: source.displayName || source.profile?.name || source.handle || source.externalId,
    hasApprovedTranscript: false,
    ranked: [] as RankedPassage[],
  }));
  const bySource = new Map(sources.map((source) => [source.sourceKey, source]));

  for (const video of videos) {
    const members = video.sourceKeys.flatMap((key) => bySource.get(key) ?? []);
    if (!members.length || !video.sourceStatements.some(({ text }) => text.trim())) continue;
    for (const source of members) source.hasApprovedTranscript = true;
    if (!questionTerms.size) continue;

    const titleTerms = terms(video.title ?? "");
    const titleMatches = [...titleTerms].filter((term) => questionTerms.has(term)).length;
    const sourceKeys = members.map(({ sourceKey }) => sourceKey);
    let index = 0;
    for (const { text, startSeconds, endSeconds } of video.sourceStatements) {
      for (const excerpt of excerpts(text)) {
        index++;
        const tokens = terms(excerpt);
        const matches = [...tokens].filter((term) => questionTerms.has(term)).length;
        if (!matches) continue;
        const score = matches * 5 + Math.min(titleMatches, 3) + matches / Math.max(tokens.size, 5);
        const passage: ComparePassage = {
          id: `${video.videoId}:${video.versionId}:${index}`,
          text: excerpt, title: video.title, url: video.url, versionId: video.versionId,
          startSeconds, endSeconds, sourceKeys,
        };
        for (const source of members) keepBest(source.ranked, { score, passage });
      }
    }
  }

  // Lead with the strongest excerpts from different sources before adding more from the same source.
  const ranked = sources.flatMap(({ ranked }) => ranked).sort(byScore);
  const highlights: ComparePassage[] = [];
  const covered = new Set<string>();
  for (const { passage } of ranked) {
    if (highlights.length === 4) break;
    if (passage.sourceKeys.every((sourceKey) => covered.has(sourceKey)) ||
        highlights.some((highlight) => highlight.text === passage.text)) continue;
    highlights.push(passage);
    for (const sourceKey of passage.sourceKeys) covered.add(sourceKey);
  }
  for (const { passage } of ranked) {
    if (highlights.length === 4) break;
    if (!highlights.some((highlight) => highlight.id === passage.id || highlight.text === passage.text)) {
      highlights.push(passage);
    }
  }
  return {
    question, highlights,
    sources: sources.map(({ ranked, ...source }) => ({ ...source, passages: ranked.map(({ passage }) => passage) })),
  };
}

import { z } from "zod";
import { sourceCategories } from "./source-category.service";
import type { SourceAccount, YouTubeSyncStore } from "./youtube-sync.store";
import type { KnowledgeMatches } from "./knowledge-index";
import { savedSynthesis, type LocalSynthesis } from "./local-ask-synthesis";

export const knowledgeQuestion = z.string().trim().min(1).max(2_000);
export const knowledgeCategories = z.array(z.number().int().positive()).max(200);
const category = z.object({ id: z.number(), name: z.string() });

export const savedKnowledgeScope = z.object({
  kind: z.literal("local-knowledge-v1"),
  categories: z.array(category),
  sourceKeys: z.array(z.string()),
  passageIds: z.array(z.string()),
  outcome: z.enum(["matches", "related", "no-match", "no-transcripts"]),
  indexing: z.boolean(),
  synthesis: savedSynthesis.optional(),
});

export async function selectKnowledgeSources(store: YouTubeSyncStore, categoryIds: readonly number[]) {
  const library = await store.listSourceAccounts();
  if (!categoryIds.length) return { categories: [], selected: library };

  const ids = new Set(categoryIds);
  const categories = sourceCategories.list().filter(({ id }) => ids.has(id));
  if (categories.length !== ids.size) return null;
  const keys = new Set(categories.flatMap(({ sourceKeys }) => sourceKeys));
  return {
    categories: categories.map(({ id, name }) => ({ id, name })),
    selected: library.filter(({ sourceKey }) => keys.has(sourceKey)),
  };
}

export function knowledgeAnswer(
  question: string,
  categories: Array<{ id: number; name: string }>,
  selected: readonly SourceAccount[],
  result: KnowledgeMatches,
  synthesis?: LocalSynthesis,
) {
  const covered = new Set(result.sourceKeysWithTranscripts);
  return {
    kind: "local-knowledge-v1" as const,
    categories,
    outcome: result.outcome,
    indexing: result.indexing,
    synthesis,
    comparison: {
      question,
      highlights: result.passages,
      sources: selected.map((source) => ({
        sourceKey: source.sourceKey,
        name: source.displayName || source.profile?.name || source.handle || source.externalId,
        hasApprovedTranscript: covered.has(source.sourceKey),
        passages: result.passages.filter((passage) => passage.sourceKeys.includes(source.sourceKey)),
      })),
    },
  };
}

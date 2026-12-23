import { z } from "zod";
import { sourceCategories } from "./source-category.service";
import type { SourceAccount, YouTubeSyncStore } from "./youtube-sync.store";
import type { KnowledgeIndex, KnowledgeMatches } from "./knowledge-index";
import type { ConversationTurn } from "./conversation.store";
import { savedSynthesis, type LocalSynthesis } from "./local-ask-synthesis";

export const knowledgeQuestion = z.string().trim().min(1).max(2_000);
export const knowledgeCategories = z.array(z.number().int().positive()).max(200);
const category = z.object({ id: z.number(), name: z.string() });

export const savedKnowledgeScope = z.object({
  kind: z.literal("local-knowledge-v1"),
  categories: z.array(category),
  sourceKeys: z.array(z.string()),
  passageIds: z.array(z.string()),
  outcome: z.enum(["matches", "related", "no-match", "no-transcripts", "needs-context"]),
  indexing: z.boolean(),
  contextTurnId: z.number().int().positive().optional(),
  synthesis: savedSynthesis.optional(),
});

function followUpQuery(question: string): string | undefined {
  const generic = /^(?:why|how so|what does that mean|what do you mean|tell me more|elaborate|(?:(?:can|could) you )?explain (?:it|this|that|more))[.!?]*$/i;
  if (generic.test(question)) return "";
  const topic = question.match(/^(?:and\s+)?(?:what|how)\s+about\s+([\s\S]+)$/i);
  if (topic) return topic[1];
  const reference = question.match(/^(?:(?:how|why|when|where)\s+)?(?:can|could|does|do|would|will|is|are|should)\s+(?:it|this|that|they|these|those)\s+([\s\S]+)$/i);
  return reference?.[1].replace(/^(?:work|apply|help)(?=\s+(?:in|during|for|with|on|when|if)\b|[.!?]*$)\s*/i, "")
    .replace(/^[.!?]+$/, "");
}

export function findAskEvidence(
  index: KnowledgeIndex,
  question: string,
  sourceKeys: readonly string[],
  previousTurn?: Pick<ConversationTurn, "id" | "question" | "answer">,
): { retrieval: KnowledgeMatches; context?: { turnId: number; question: string } } {
  const query = followUpQuery(question);
  if (query === undefined) return { retrieval: index.search(question, sourceKeys) };

  const previous = savedKnowledgeScope.safeParse(previousTurn?.answer);
  const restored = index.restore(sourceKeys, previous.data?.passageIds ?? []);
  if (!previousTurn || !previous.success || !restored.passages.length) {
    return { retrieval: { ...restored, outcome: "needs-context", indexing: false } };
  }

  const context = { turnId: previousTurn.id, question: previousTurn.question.slice(0, 700) };
  if (query) {
    const versionIds = [...new Set(restored.passages.map(({ versionId }) => versionId))];
    const retrieval = index.search(query, sourceKeys, versionIds);
    if (retrieval.passages.length) return { retrieval, context };
  }
  const outcome = !query && previous.data.outcome === "matches" ? "matches" : "related";
  return { retrieval: { ...restored, outcome, indexing: false }, context };
}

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
  contextTurnId?: number,
) {
  const covered = new Set(result.sourceKeysWithTranscripts);
  return {
    kind: "local-knowledge-v1" as const,
    categories,
    outcome: result.outcome,
    indexing: result.indexing,
    synthesis,
    contextTurnId,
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

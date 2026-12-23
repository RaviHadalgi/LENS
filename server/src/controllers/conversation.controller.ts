import type { Request, Response } from "express";
import { z } from "zod";

import { ConversationStore, type Conversation } from "../services/conversation.store";
import { compareSources } from "../services/compare.service";
import { YouTubeSyncStore } from "../services/youtube-sync.store";
import { sourceCategories } from "../services/source-category.service";
import { LocalAskSynthesis } from "../services/local-ask-synthesis";
import {
  findAskEvidence, knowledgeAnswer, knowledgeCategories, knowledgeQuestion, savedKnowledgeScope, selectKnowledgeSources,
} from "../services/knowledge-search.service";

const conversationStore = new ConversationStore();
const libraryStore = new YouTubeSyncStore();
const localSynthesis = new LocalAskSynthesis();
const modelPreferenceInput = z.object({ model: z.string().trim().min(1).max(200).nullable() });

const appendTurnSchema = z.object({
  conversationId: z.string().uuid().nullable(),
  question: knowledgeQuestion,
  mode: z.enum(["all", "related", "deep"]).default("all"),
  categoryIds: knowledgeCategories.default([]),
});

const groupScopeSchema = z.object({
  dimensionScope: z.literal(true).optional(),
  categories: z.array(z.object({ id: z.number(), name: z.string() })),
  sourceKeys: z.array(z.string()),
});

async function withGroupAnswers(conversation: Conversation): Promise<Conversation> {
  const scopes = conversation.turns.map(({ answer }) => ({
    knowledge: savedKnowledgeScope.safeParse(answer),
    group: groupScopeSchema.safeParse(answer),
  }));
  if (!scopes.some(({ knowledge, group }) => knowledge.success || group.success)) return conversation;
  const legacyIds = scopes.some(({ knowledge, group }) =>
    !knowledge.success && group.success && !group.data.dimensionScope,
  ) ? sourceCategories.legacyIds() : new Map<number, number>();
  const library = new Map((await libraryStore.listSourceAccounts()).map((source) => [source.sourceKey, source]));
  return {
    ...conversation,
    turns: conversation.turns.map((turn, index) => {
      const { knowledge, group } = scopes[index];
      if (knowledge.success) {
        const { categories, sourceKeys, passageIds, outcome, indexing, synthesis, contextTurnId } = knowledge.data;
        const selected = sourceKeys.flatMap((key) => library.get(key) ?? []);
        const restored = libraryStore.getKnowledgeIndex().restore(selected.map(({ sourceKey }) => sourceKey), passageIds);
        const evidenceChanged = restored.passages.length !== passageIds.length;
        return {
          ...turn,
          answer: knowledgeAnswer(turn.question, categories, selected, {
            ...restored, indexing,
            outcome: evidenceChanged ? "evidence-changed" : outcome,
          }, evidenceChanged ? undefined : synthesis, contextTurnId),
        };
      }
      if (!group.success) return turn;
      const scope = group;
      const selected = scope.data.sourceKeys.flatMap((key) => library.get(key) ?? []);
      return {
        ...turn,
        answer: {
          categories: scope.data.dimensionScope ? scope.data.categories : scope.data.categories.map(({ id, name }) => ({
            id: legacyIds.get(id) ?? -id, name,
          })),
          comparison: compareSources(turn.question, selected, libraryStore.compareVideos(selected.map(({ sourceKey }) => sourceKey))),
        },
      };
    }),
  };
}

export async function listConversations(
  _req: Request,
  res: Response,
): Promise<void> {
  res.status(200).json({
    conversations: await conversationStore.listConversations(),
  });
}

export async function getAskModel(_req: Request, res: Response): Promise<void> {
  res.json(await localSynthesis.status(conversationStore.getPreferredAskModel()));
}

export async function setAskModel(req: Request, res: Response): Promise<void> {
  const input = modelPreferenceInput.safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ message: "Choose an installed model or Source excerpts only." });
    return;
  }
  const { model } = input.data;
  const status = await localSynthesis.status(model);
  if (model !== null && status.modelStatus !== "ready") {
    res.status(409).json({ message: status.modelStatus === "incompatible"
      ? "That model does not support text answers. Choose a chat model."
      : "This model is unavailable. Check Ollama's connection and choose an installed local model." });
    return;
  }
  conversationStore.setPreferredAskModel(status.selectedModel);
  res.json(status);
}

export async function getConversation(
  req: Request,
  res: Response,
): Promise<void> {
  const conversationId = req.params["conversationId"];

  if (typeof conversationId !== "string" || !z.string().uuid().safeParse(conversationId).success) {
    res.status(400).json({ status: "invalid", message: "A valid conversation ID is required." });
    return;
  }

  const conversation = await conversationStore.getConversation(conversationId);

  if (!conversation) {
    res.status(404).json({ status: "not-found", message: "Conversation not found." });
    return;
  }

  res.status(200).json({ conversation: await withGroupAnswers(conversation) });
}

export async function deleteConversation(
  req: Request,
  res: Response,
): Promise<void> {
  const conversationId = req.params["conversationId"];

  if (typeof conversationId !== "string" || !z.string().uuid().safeParse(conversationId).success) {
    res.status(400).json({ status: "invalid", message: "A valid conversation ID is required." });
    return;
  }

  if (!await conversationStore.deleteConversation(conversationId)) {
    res.status(404).json({ status: "not-found", message: "Conversation not found." });
    return;
  }

  res.status(204).send();
}

export async function appendConversationTurn(
  req: Request,
  res: Response,
): Promise<void> {
  const input = appendTurnSchema.safeParse(req.body);

  if (!input.success) {
    res.status(400).json({ status: "invalid", message: "Enter a question of up to 2,000 characters and valid categories." });
    return;
  }

  const { conversationId, question, mode, categoryIds } = input.data;
  const scope = await selectKnowledgeSources(libraryStore, categoryIds);
  if (!scope) {
    res.status(409).json({ message: "A selected category was removed. Update your selection and try again." });
    return;
  }
  const sourceKeys = scope.selected.map(({ sourceKey }) => sourceKey);
  const index = libraryStore.getKnowledgeIndex();
  const previousTurn = conversationId ? conversationStore.getLatestTurn(conversationId) : undefined;
  const { retrieval, context } = findAskEvidence(index, question, sourceKeys, previousTurn);
  const passageIds = retrieval.passages.map(({ id }) => id);
  if (res.destroyed) return;
  const controller = new AbortController();
  const disconnect = () => controller.abort();
  res.once("close", disconnect);
  const synthesis = retrieval.outcome === "matches" && !retrieval.indexing
    ? await localSynthesis.answer(
      question, retrieval.passages, controller.signal, conversationStore.getPreferredAskModel(), context?.question,
    )
    : undefined;
  res.off("close", disconnect);
  if (res.destroyed) return;
  const evidenceStillEligible = synthesis?.status !== "generated" ||
    index.restore(sourceKeys, passageIds).passages.length === passageIds.length;
  const answer = {
    kind: "local-knowledge-v1", categories: scope.categories, sourceKeys,
    passageIds, outcome: retrieval.outcome, indexing: retrieval.indexing,
    contextTurnId: context?.turnId,
    synthesis: evidenceStillEligible ? synthesis : undefined,
  };
  const result = await conversationStore.appendTurn({ conversationId, question, mode, answer });

  if (!result) {
    res.status(404).json({ status: "not-found", message: "Conversation not found." });
    return;
  }

  res.status(result.created ? 201 : 200).json({ ...result, conversation: await withGroupAnswers(result.conversation) });
}

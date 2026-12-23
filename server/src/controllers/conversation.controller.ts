import type { Request, Response } from "express";
import { z } from "zod";

import { ConversationStore, type Conversation } from "../services/conversation.store";
import { compareSources } from "../services/compare.service";
import { YouTubeSyncStore } from "../services/youtube-sync.store";
import { sourceCategories } from "../services/source-category.service";

const conversationStore = new ConversationStore();
const libraryStore = new YouTubeSyncStore();

const answerSchema = z.object({
  summary: z.string().max(100_000),
  sources: z.array(z.object({
    creator: z.string().max(1_000),
    perspective: z.string().max(2_000),
    context: z.string().max(10_000),
    statement: z.string().max(100_000),
    timestamp: z.string().max(100),
  })).max(100),
  commonGround: z.string().max(100_000),
  differences: z.string().max(100_000),
  stats: z.object({
    sources: z.number().int().nonnegative(),
    knowledgeItems: z.number().int().nonnegative(),
    repeatedFiltered: z.number().int().nonnegative(),
    newConnections: z.number().int().nonnegative(),
  }),
});

const appendTurnSchema = z.object({
  conversationId: z.string().uuid().nullable(),
  question: z.string().trim().min(1).max(10_000),
  mode: z.enum(["all", "related", "deep"]),
  answer: answerSchema.optional(),
  categoryIds: z.array(z.number().int().positive()).min(1).optional(),
}).refine((input) => input.categoryIds ? input.question.length <= 2_000 : input.answer !== undefined);

const groupScopeSchema = z.object({
  dimensionScope: z.literal(true).optional(),
  categories: z.array(z.object({ id: z.number(), name: z.string() })),
  sourceKeys: z.array(z.string()),
});

async function withGroupAnswers(conversation: Conversation): Promise<Conversation> {
  const scopes = conversation.turns.map(({ answer }) => groupScopeSchema.safeParse(answer));
  if (!scopes.some(({ success }) => success)) return conversation;
  const legacyIds = scopes.some((scope) => scope.success && !scope.data.dimensionScope) ? sourceCategories.legacyIds() : new Map<number, number>();
  const library = new Map((await libraryStore.listSourceAccounts()).map((source) => [source.sourceKey, source]));
  return {
    ...conversation,
    turns: conversation.turns.map((turn, index) => {
      const scope = scopes[index];
      if (!scope.success) return turn;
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
    res.status(400).json({ status: "invalid", message: "Enter a valid question. Questions scoped to categories can be up to 2,000 characters." });
    return;
  }

  const { conversationId, question, mode, categoryIds } = input.data;
  let answer: unknown = input.data.answer;
  if (categoryIds) {
    const ids = new Set(categoryIds);
    const categories = sourceCategories.list().filter(({ id }) => ids.has(id));
    if (categories.length !== ids.size) {
      res.status(409).json({ message: "A selected category was removed. Update your selection and try again." });
      return;
    }
    const sourceKeys = [...new Set(categories.flatMap((category) => category.sourceKeys))];
    if (!sourceKeys.length) {
      res.status(400).json({ message: "Add a source to the selected categories before asking a question." });
      return;
    }
    answer = { dimensionScope: true, categories: categories.map(({ id, name }) => ({ id, name })), sourceKeys };
  }
  const result = await conversationStore.appendTurn({ conversationId, question, mode, answer });

  if (!result) {
    res.status(404).json({ status: "not-found", message: "Conversation not found." });
    return;
  }

  res.status(result.created ? 201 : 200).json({ ...result, conversation: await withGroupAnswers(result.conversation) });
}

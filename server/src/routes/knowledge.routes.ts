import { json, Router } from "express";
import { z } from "zod";
import { knowledgeAnswer, knowledgeCategories, knowledgeQuestion, selectKnowledgeSources } from "../services/knowledge-search.service";
import { YouTubeSyncStore } from "../services/youtube-sync.store";

const searchInput = z.object({ question: knowledgeQuestion, categoryIds: knowledgeCategories.default([]) });

export function createKnowledgeRouter(store = new YouTubeSyncStore()) {
  const router = Router();
  router.post("/search", json({ limit: "24kb" }), async (req, res) => {
    const input = searchInput.safeParse(req.body);
    if (!input.success) {
      res.status(400).json({ message: "Enter a question of up to 2,000 characters and valid categories." });
      return;
    }
    const { question, categoryIds } = input.data;
    const scope = await selectKnowledgeSources(store, categoryIds);
    if (!scope) {
      res.status(409).json({ message: "A selected category was removed. Update your selection and try again." });
      return;
    }
    const result = store.getKnowledgeIndex().search(question, scope.selected.map(({ sourceKey }) => sourceKey));
    res.json(knowledgeAnswer(question, scope.categories, scope.selected, result));
  });
  return router;
}

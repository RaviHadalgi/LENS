import { json, Router } from "express";
import { z } from "zod";
import { compareSources } from "../services/compare.service";
import { YouTubeSyncStore } from "../services/youtube-sync.store";

const requestSchema = z.object({
  question: z.string().trim().min(1).max(2000),
  sourceKeys: z.array(z.string().min(1).max(512)).min(1),
});

export function createCompareRouter(store = new YouTubeSyncStore()) {
  const router = Router();
  router.post("/", json({ limit: "256kb" }), async (req, res) => {
    const input = requestSchema.safeParse(req.body);
    if (!input.success) {
      res.status(400).json({ message: "Enter a question of up to 2,000 characters and choose at least one saved source." });
      return;
    }
    const { question, sourceKeys } = input.data;
    const keys = [...new Set(sourceKeys)];
    const library = new Map((await store.listSourceAccounts()).map((source) => [source.sourceKey, source]));
    const selected = keys.flatMap((key) => library.get(key) ?? []);
    if (selected.length !== keys.length) {
      res.status(409).json({ message: "A selected source was removed. Check your selection and try again." });
      return;
    }
    res.json(compareSources(question, selected, store.compareVideos(keys)));
  });
  return router;
}

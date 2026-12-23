import { json, Router } from "express";
import { z } from "zod";
import { YouTubeSyncStore } from "../services/youtube-sync.store";

const nameInput = z.object({ name: z.string().trim().min(1).max(80) });
const categoryId = z.coerce.number().int().positive();
const memberships = z.object({
  sourceKey: z.string().min(1).max(512),
  categoryIds: z.array(z.number().int().positive()),
});

export function createSourceCategoryRouter(store = new YouTubeSyncStore()) {
  const router = Router();
  const list = () => ({ categories: store.listSourceCategories() });
  router.use(json());
  router.get("/", (_req, res) => res.json(list()));
  router.post("/", (req, res) => {
    const input = nameInput.safeParse(req.body);
    if (!input.success) return res.status(400).json({ message: "Enter a category name of up to 80 characters." });
    if (!store.createSourceCategory(input.data.name)) return res.status(409).json({ message: "That category name already exists." });
    return res.status(201).json(list());
  });
  router.put("/memberships", (req, res) => {
    const input = memberships.safeParse(req.body);
    if (!input.success) return res.status(400).json({ message: "Choose a saved source and valid categories." });
    const result = store.setSourceCategories(input.data.sourceKey, input.data.categoryIds);
    if (result === "missing-source") return res.status(404).json({ message: "This source was removed." });
    if (result === "missing-category") return res.status(409).json({ message: "A category was removed. Refresh Sources and try again." });
    return res.json(list());
  });
  router.patch("/:id", (req, res) => {
    const id = categoryId.safeParse(req.params.id);
    const input = nameInput.safeParse(req.body);
    if (!id.success || !input.success) return res.status(400).json({ message: "Choose a category and enter a name of up to 80 characters." });
    const result = store.renameSourceCategory(id.data, input.data.name);
    if (result === "missing") return res.status(404).json({ message: "This category was removed." });
    if (result === "duplicate") return res.status(409).json({ message: "That category name already exists." });
    return res.json(list());
  });
  router.delete("/:id", (req, res) => {
    const id = categoryId.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ message: "Choose a valid category." });
    if (!store.deleteSourceCategory(id.data)) return res.status(404).json({ message: "This category was removed." });
    return res.json(list());
  });
  return router;
}

import type { Request, Response } from "express";
import { z } from "zod";

import { LifeDimensionStore } from "../services/life-dimension.store";

const store = new LifeDimensionStore();
const dimensionInput = z.object({
  name: z.string().trim().min(1, "Enter a dimension name.").max(100, "Use 100 characters or fewer."),
  color: z.string().regex(/^#[0-9a-f]{6}$/i, "Choose a valid color."),
});
const dimensionId = z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(z.number().int());
const dimensionOrder = z.object({ ids: z.array(z.number().int().positive()) });

export function listLifeDimensions(_req: Request, res: Response): void {
  res.json({ dimensions: store.list() });
}

export function reorderLifeDimensions(req: Request, res: Response): void {
  const input = dimensionOrder.safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ message: "Provide the dimension IDs in priority order." });
    return;
  }
  const { dimensions, applied } = store.reorder(input.data.ids);
  if (!applied) {
    res.status(409).json({
      message: "The order needs every current dimension exactly once. Review the list and try again.",
      dimensions,
    });
    return;
  }
  res.json({ dimensions });
}

export function createLifeDimension(req: Request, res: Response): void {
  const input = dimensionInput.extend({ requestId: z.uuid("A valid request ID is required.") }).safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ message: input.error.issues[0]?.message ?? "Enter a name and choose a color." });
    return;
  }
  const { requestId, ...dimension } = input.data;
  res.status(201).json({ dimension: store.create(dimension, requestId.toLowerCase()) });
}

export function updateLifeDimension(req: Request, res: Response): void {
  const id = parseId(req, res);
  if (id === null) return;
  const input = parseInput(req, res);
  if (!input) return;

  const dimension = store.update(id, input);
  if (!dimension) {
    res.status(404).json({ message: "This dimension is no longer available." });
    return;
  }
  res.json({ dimension });
}

export function deleteLifeDimension(req: Request, res: Response): void {
  const id = parseId(req, res);
  if (id === null) return;
  store.delete(id);
  res.status(204).end();
}

function parseInput(req: Request, res: Response): z.infer<typeof dimensionInput> | null {
  const input = dimensionInput.safeParse(req.body);
  if (input.success) return input.data;
  res.status(400).json({ message: input.error.issues[0]?.message ?? "Enter a name and choose a color." });
  return null;
}

function parseId(req: Request, res: Response): number | null {
  const id = dimensionId.safeParse(req.params["dimensionId"]);
  if (id.success) return id.data;
  res.status(400).json({ message: "A valid dimension ID is required." });
  return null;
}

import type { Request, Response } from "express";
import { z } from "zod";

import { sourceCategories } from "../services/source-category.service";

const store = sourceCategories.dimensions;
const dimensionInput = z.object({
  name: z.string().trim().min(1, "Enter a dimension name.").max(100, "Use 100 characters or fewer."),
  color: z.string().regex(/^#[0-9a-f]{6}$/i, "Choose a valid color."),
});
const dimensionUpdate = dimensionInput.extend({
  description: z.string().trim().max(2000, "Use up to 2,000 characters for the description.").optional(),
});
const dimensionId = z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(z.number().int());
const idOrder = z.object({ ids: z.array(z.number().int().positive()) });
const goalInput = z.object({
  title: z.string().trim().min(1, "Enter a goal title.").max(120, "Use up to 120 characters for the title."),
  type: z.string().trim().min(1, "Enter a goal type.").max(80, "Use up to 80 characters for the type."),
  frequency: z.string().trim().min(1, "Enter a frequency.").max(80, "Use up to 80 characters for the frequency."),
  description: z.string().trim().max(2000, "Use up to 2,000 characters for the description."),
});
const newGoalInput = goalInput.extend({ requestId: z.uuid("A valid request ID is required.") });

export function listLifeDimensions(_req: Request, res: Response): void {
  res.json({ dimensions: store.list() });
}

export function reorderLifeDimensions(req: Request, res: Response): void {
  const input = idOrder.safeParse(req.body);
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
  sourceCategories.delete(id);
  res.status(204).end();
}

export function listLifeGoals(req: Request, res: Response): void {
  const dimension = parseId(req, res);
  if (dimension === null) return;
  const goals = store.listGoals(dimension);
  if (!goals) {
    res.status(404).json({ message: "This dimension is no longer available." });
    return;
  }
  res.json({ goals });
}

export function createLifeGoal(req: Request, res: Response): void {
  const dimension = parseId(req, res);
  if (dimension === null) return;
  const input = newGoalInput.safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ message: input.error.issues[0]?.message ?? "Enter your goal details." });
    return;
  }
  const { requestId, ...data } = input.data;
  const goal = store.createGoal(dimension, data, requestId.toLowerCase());
  if (!goal) {
    res.status(404).json({ message: "This dimension is no longer available." });
    return;
  }
  res.status(201).json({ goal });
}

export function updateLifeGoal(req: Request, res: Response): void {
  const dimension = parseId(req, res);
  if (dimension === null) return;
  const id = parseId(req, res, "goalId");
  if (id === null) return;
  const input = goalInput.safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ message: input.error.issues[0]?.message ?? "Enter your goal details." });
    return;
  }
  const goal = store.updateGoal(dimension, id, input.data);
  if (!goal) {
    res.status(404).json({ message: "This goal is no longer available in this dimension." });
    return;
  }
  res.json({ goal });
}

export function deleteLifeGoal(req: Request, res: Response): void {
  const dimension = parseId(req, res);
  if (dimension === null) return;
  const id = parseId(req, res, "goalId");
  if (id === null) return;
  if (!store.deleteGoal(dimension, id)) {
    res.status(404).json({ message: "This goal is no longer available in this dimension." });
    return;
  }
  res.status(204).end();
}

export function reorderLifeGoals(req: Request, res: Response): void {
  const dimension = parseId(req, res);
  if (dimension === null) return;
  const input = idOrder.safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ message: "Provide the goal IDs in priority order." });
    return;
  }
  const result = store.reorderGoals(dimension, input.data.ids);
  if (!result) {
    res.status(404).json({ message: "This dimension is no longer available." });
    return;
  }
  if (!result.applied) {
    res.status(409).json({
      message: "The order needs every goal in this dimension exactly once. Review the list and try again.",
      goals: result.goals,
    });
    return;
  }
  res.json({ goals: result.goals });
}

function parseInput(req: Request, res: Response): z.infer<typeof dimensionUpdate> | null {
  const input = dimensionUpdate.safeParse(req.body);
  if (input.success) return input.data;
  res.status(400).json({ message: input.error.issues[0]?.message ?? "Enter a name and choose a color." });
  return null;
}

function parseId(req: Request, res: Response, key: "dimensionId" | "goalId" = "dimensionId"): number | null {
  const id = dimensionId.safeParse(req.params[key]);
  if (id.success) return id.data;
  res.status(400).json({ message: key === "dimensionId" ? "A valid dimension ID is required." : "A valid goal ID is required." });
  return null;
}

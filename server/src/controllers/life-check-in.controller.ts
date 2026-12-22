import type { Request, Response } from "express";
import { z } from "zod";
import { LifeDimensionStore } from "../services/life-dimension.store";
import { recommendLifeActivities } from "../services/life-recommendations.service";
import { YouTubeSyncStore } from "../services/youtube-sync.store";

const life = new LifeDimensionStore();
const library = new YouTubeSyncStore();
const score = z.number().int().min(0).max(10);
const input = z.object({
  answers: z.array(z.string().trim().max(1000)).length(8).refine((values) => values.some(Boolean)),
  ratings: z.array(z.object({ dimensionId: z.number().int().positive(), current: score, desired: score })).min(1).max(200),
  sourceKeys: z.array(z.string().trim().min(1).max(400)).max(20),
  requestId: z.uuid(),
});

export function listLifeCheckIns(_req: Request, res: Response): void {
  res.json({ checkIns: life.listCheckIns() });
}

export function createLifeCheckIn(req: Request, res: Response): void {
  const parsed = input.safeParse(req.body);
  if (!parsed.success || new Set(parsed.data.ratings.map(({ dimensionId }) => dimensionId)).size !== parsed.data.ratings.length) {
    res.status(400).json({ message: "Answer at least one reflection question and enter current and desired ratings for at least one dimension." });
    return;
  }
  const { requestId, ...data } = parsed.data;
  const checkIn = life.saveCheckIn({ ...data, sourceKeys: [...new Set(data.sourceKeys)] }, requestId.toLowerCase());
  if (!checkIn) {
    res.status(409).json({ message: "A rated dimension was removed. Update your ratings and try again.", dimensions: life.list() });
    return;
  }
  res.status(201).json({ checkIn });
}

export async function getLifeCheckInActivities(req: Request, res: Response): Promise<void> {
  const id = z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(z.number().int()).safeParse(req.params["checkInId"]);
  const checkIn = id.success ? life.getCheckIn(id.data) : null;
  if (!checkIn) {
    res.status(404).json({ message: "This Life check-in could not be found." });
    return;
  }
  const selected = new Set(checkIn.sourceKeys);
  const sources = selected.size ? (await library.listSourceAccounts()).filter(({ sourceKey }) => selected.has(sourceKey)) : [];
  const videos = (await Promise.all(sources.map(async (source) => {
    const sourceName = source.displayName || source.handle || source.externalId;
    return (await library.listSourceVideos(source.sourceKey, undefined, 24)).map((video) => ({ ...video, sourceName }));
  }))).flat();
  const goals = new Map(checkIn.ratings.map(({ dimensionId }) => [dimensionId, life.listGoals(dimensionId) ?? []]));
  res.json({ activities: recommendLifeActivities(checkIn, goals, videos) });
}

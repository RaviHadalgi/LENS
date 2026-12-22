import { Router } from "express";
import type { TrackerSignInBucket } from "../models/tracker.model";
import { YouTubeSyncStore } from "../services/youtube-sync.store";

export function createTrackerRouter(
  listSignInBuckets: (since: string) => TrackerSignInBucket[],
  library = new YouTubeSyncStore(),
) {
  const router = Router();

  router.get("/", async (_req, res) => {
    const overview = await library.getTrackerOverview();
    const buckets = listSignInBuckets(overview.days[0].date);
    const byDate = new Map(buckets.map(({ date, total }) => [date, total]));
    overview.totals.sessions = buckets.reduce((sum, { total }) => sum + total, 0);
    for (const day of overview.days) day.sessions = byDate.get(day.date) ?? 0;
    res.json(overview);
  });
  return router;
}

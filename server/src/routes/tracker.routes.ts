import { Router } from "express";

import { getTrackerOverview, recordTrackerSession } from "../controllers/source.controller";

const router = Router();

router.get("/", getTrackerOverview);
router.put("/sessions/:sessionId", recordTrackerSession);

export default router;

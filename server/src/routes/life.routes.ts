import { Router } from "express";

import { getLifeQuizAnalysis, listLifeQuizAnalyses } from "../controllers/source.controller";

const router = Router();

router.get("/topics", listLifeQuizAnalyses);
router.get("/topics/:sourceKey/:videoId", getLifeQuizAnalysis);

export default router;

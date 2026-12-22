import { json, Router } from "express";

import { getLifeQuizAnalysis, listLifeQuizAnalyses } from "../controllers/source.controller";
import {
  createLifeDimension,
  deleteLifeDimension,
  listLifeDimensions,
  reorderLifeDimensions,
  updateLifeDimension,
} from "../controllers/life-dimension.controller";

const router = Router();

router.get("/topics", listLifeQuizAnalyses);
router.get("/topics/:sourceKey/:videoId", getLifeQuizAnalysis);
router.get("/dimensions", listLifeDimensions);
router.post("/dimensions", json(), createLifeDimension);
router.put("/dimensions/order", json(), reorderLifeDimensions);
router.put("/dimensions/:dimensionId", json(), updateLifeDimension);
router.delete("/dimensions/:dimensionId", deleteLifeDimension);

export default router;

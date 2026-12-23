import { json, Router } from "express";
import { sourceCategories } from "../services/source-category.service";

import { getLifeQuizAnalysis, listLifeQuizAnalyses } from "../controllers/source.controller";
import { createLifeCheckIn, getLifeCheckInActivities, listLifeCheckIns } from "../controllers/life-check-in.controller";
import {
  createLifeDimension,
  createLifeGoal,
  deleteLifeDimension,
  deleteLifeGoal,
  listLifeDimensions,
  listLifeGoals,
  reorderLifeDimensions,
  reorderLifeGoals,
  updateLifeDimension,
  updateLifeGoal,
} from "../controllers/life-dimension.controller";

const router = Router();

router.get("/check-ins", listLifeCheckIns);
router.post("/check-ins", json(), createLifeCheckIn);
router.get("/check-ins/:checkInId/activities", getLifeCheckInActivities);
router.get("/topics", listLifeQuizAnalyses);
router.get("/topics/:sourceKey/:videoId", getLifeQuizAnalysis);
router.use("/dimensions", (_req, _res, next) => {
  sourceCategories.ensureMigrated();
  next();
});
router.get("/dimensions", listLifeDimensions);
router.post("/dimensions", json(), createLifeDimension);
router.put("/dimensions/order", json(), reorderLifeDimensions);
router.put("/dimensions/:dimensionId", json(), updateLifeDimension);
router.delete("/dimensions/:dimensionId", deleteLifeDimension);
router.get("/dimensions/:dimensionId/goals", listLifeGoals);
router.post("/dimensions/:dimensionId/goals", json(), createLifeGoal);
router.put("/dimensions/:dimensionId/goals/order", json(), reorderLifeGoals);
router.put("/dimensions/:dimensionId/goals/:goalId", json(), updateLifeGoal);
router.delete("/dimensions/:dimensionId/goals/:goalId", deleteLifeGoal);

export default router;

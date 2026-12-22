import { json, Router } from "express";

import {
  analyzeSource,
  completeSourceQuizAttempt,
  deleteSource,
  deleteSourceVideoTranscript,
  getSavedSource,
  getSourceQuiz,
  getSourceVideo,
  listAskSuggestions,
  listQuizTopics,
  listReviewQueue,
  listSources,
  listSourceVideos,
  processSourceVideo,
  startSourceQuizAttempt,
  syncSavedSource,
  syncYouTubeChannel,
  updateSavedSourceProfile,
  updateSourceVideoStatus,
} from "../controllers/source.controller";

const router = Router();

// Preserve the 200,000-character transcript allowance after JSON encoding.
router.post(
  "/:sourceKey/videos/:videoId/process",
  json({ limit: "2mb" }),
  processSourceVideo,
);
router.use(json());

router.get("/", listSources);
router.get("/review-queue", listReviewQueue);
router.get("/ask-suggestions", listAskSuggestions);
router.post("/analyze", analyzeSource);
router.post("/youtube/sync", syncYouTubeChannel);
router.get("/:sourceKey", getSavedSource);
router.patch("/:sourceKey", updateSavedSourceProfile);
router.delete("/:sourceKey", deleteSource);
router.post("/:sourceKey/sync", syncSavedSource);
router.get("/:sourceKey/quiz-topics", listQuizTopics);
router.get("/:sourceKey/videos", listSourceVideos);
router.get("/:sourceKey/videos/:videoId", getSourceVideo);
router.get("/:sourceKey/videos/:videoId/quiz", getSourceQuiz);
router.post("/:sourceKey/videos/:videoId/quiz-attempts", startSourceQuizAttempt);
router.put("/:sourceKey/videos/:videoId/quiz-attempts/:attemptId", completeSourceQuizAttempt);
router.delete(
  "/:sourceKey/videos/:videoId/transcript",
  deleteSourceVideoTranscript,
);
router.patch("/:sourceKey/videos/:videoId/status", updateSourceVideoStatus);

export default router;

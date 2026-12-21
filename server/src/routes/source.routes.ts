import { json, Router } from "express";

import {
  analyzeSource,
  deleteSource,
  deleteSourceVideoTranscript,
  getSavedSource,
  listSources,
  listSourceVideos,
  processSourceVideo,
  saveSourceVideoSummary,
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
router.post("/analyze", analyzeSource);
router.post("/youtube/sync", syncYouTubeChannel);
router.get("/:sourceKey", getSavedSource);
router.patch("/:sourceKey", updateSavedSourceProfile);
router.delete("/:sourceKey", deleteSource);
router.post("/:sourceKey/sync", syncSavedSource);
router.get("/:sourceKey/videos", listSourceVideos);
router.put("/:sourceKey/videos/:videoId/summary", saveSourceVideoSummary);
router.delete(
  "/:sourceKey/videos/:videoId/transcript",
  deleteSourceVideoTranscript,
);
router.patch("/:sourceKey/videos/:videoId/status", updateSourceVideoStatus);

export default router;

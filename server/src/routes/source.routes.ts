import { Router } from "express";

import {
  analyzeSource,
  deleteSource,
  deleteSourceVideoTranscript,
  getSavedSource,
  listSources,
  listSourceVideos,
  processSourceVideo,
  syncSavedSource,
  syncYouTubeChannel,
  updateSavedSourceProfile,
  updateSourceVideoStatus,
} from "../controllers/source.controller";

const router = Router();

router.get("/", listSources);
router.post("/analyze", analyzeSource);
router.post("/youtube/sync", syncYouTubeChannel);
router.get("/:sourceKey", getSavedSource);
router.patch("/:sourceKey", updateSavedSourceProfile);
router.delete("/:sourceKey", deleteSource);
router.post("/:sourceKey/sync", syncSavedSource);
router.get("/:sourceKey/videos", listSourceVideos);
router.delete("/:sourceKey/videos/:videoId/transcript", deleteSourceVideoTranscript);
router.patch("/:sourceKey/videos/:videoId/status", updateSourceVideoStatus);
router.post("/:sourceKey/videos/:videoId/process", processSourceVideo);

export default router;

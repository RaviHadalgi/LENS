import type { Request, Response } from "express";
import { z } from "zod";

import type {
  AnalyzeSourceRequest,
  QuizAttempt,
  SourceQuiz,
  YouTubeRecentVideo,
} from "../models/source.model";
import { SourceService } from "../services/source.service";
import { buildSourceQuiz } from "../services/source-quiz.service";
import { buildAskSuggestions } from "../services/ask-suggestions.service";
import { YouTubeSyncService } from "../services/youtube-sync.service";
import { YouTubeSyncStore } from "../services/youtube-sync.store";
import {
  TranscriptProcessingAdapter,
  transcriptInputSchema,
  VideoProcessingService,
} from "../services/video-processing.service";

const sourceService = new SourceService();
const youtubeSyncService = new YouTubeSyncService();
const youtubeSyncStore = new YouTubeSyncStore();
const refreshingSources = new Set<string>();
const profileField = z.string().trim().max(5_000).default("");
const sourceProfileSchema = z.object({
  name: z.string().trim().min(1).max(160),
  selfDescription: profileField,
  education: profileField,
  professionalExperience: profileField,
  relevantExpertise: profileField,
  perspective: profileField,
  evidenceStyle: profileField,
  userPerspective: profileField,
  userRelevantFor: profileField,
  userNotes: profileField,
});
const sourceImportSchema = z.object({
  url: z.string().trim().min(1).max(2_000),
  backfill: z.enum(["recent", "all"]).optional(),
  profile: sourceProfileSchema.optional(),
});
const quizSubmissionSchema = z.object({
  selectedOptions: z.array(z.number().int().nonnegative()).min(2).max(5),
});

export async function listSources(_req: Request, res: Response): Promise<void> {
  const sources = await youtubeSyncStore.listSourceAccounts();

  res.status(200).json({
    sources,
  });
}

export async function listReviewQueue(_req: Request, res: Response): Promise<void> {
  res.json(await youtubeSyncStore.listReviewQueue());
}

export async function listAskSuggestions(_req: Request, res: Response): Promise<void> {
  const sources = await youtubeSyncStore.listAskSuggestionSources();
  res.json({ suggestions: buildAskSuggestions(sources) });
}

export async function deleteSource(
  req: Request,
  res: Response,
): Promise<void> {
  const sourceKey = req.params["sourceKey"];

  if (typeof sourceKey !== "string" || sourceKey.length === 0) {
    res.status(400).json({
      status: "invalid",
      message: "A source key is required.",
    });
    return;
  }

  if (refreshingSources.has(sourceKey)) {
    res.status(409).json({ message: "Wait for this source to finish syncing before removing it." });
    return;
  }
  const deleted = await youtubeSyncStore.deleteSource(sourceKey);

  if (!deleted) {
    res.status(404).json({
      status: "not-found",
      message: "Source not found.",
    });
    return;
  }

  res.status(200).json({
    status: "deleted",
    ...deleted,
  });
}

export async function analyzeSource(
  req: Request,
  res: Response,
): Promise<void> {
  const body = req.body as Partial<AnalyzeSourceRequest>;

  if (typeof body.url !== "string") {
    res.status(400).json({
      status: "invalid",
      message: "A source URL is required.",
    });
    return;
  }

  const result = await sourceService.analyzeUrl(body.url);

  const statusCode =
    result.status === "invalid"
      ? 400
      : result.status === "unsupported"
        ? 422
        : 200;

  res.status(statusCode).json(result);
}

export async function syncYouTubeChannel(
  req: Request,
  res: Response,
): Promise<void> {
  const request = sourceImportSchema.safeParse(req.body);
  if (!request.success) {
    res.status(400).json({
      status: "invalid",
      message: "Enter a valid source URL and review the profile fields before saving.",
    });
    return;
  }

  const { url, backfill, profile } = request.data;
  const result = await youtubeSyncService.syncUrl(url, { backfill, profile });

  res.status(result.status === "failed" ? 422 : 200).json(result);
}

export async function syncSavedSource(
  req: Request,
  res: Response,
): Promise<void> {
  const sourceKey = req.params["sourceKey"];

  if (typeof sourceKey !== "string" || sourceKey.length === 0) {
    res.status(400).json({
      status: "invalid",
      message: "A source key is required.",
    });
    return;
  }

  const source = await youtubeSyncStore.getSourceAccount(sourceKey);

  if (!source) {
    res.status(404).json({
      status: "not-found",
      message: "Source not found.",
    });
    return;
  }

  const syncUrl = source.sourceType === "channel" && source.externalId
    ? `https://www.youtube.com/channel/${encodeURIComponent(source.externalId)}`
    : source.url;
  if (refreshingSources.has(sourceKey)) {
    res.status(409).json({ message: "This source is already syncing." });
    return;
  }
  refreshingSources.add(sourceKey);
  try {
    const result = await youtubeSyncService.syncUrl(syncUrl, { older: req.body?.older === true });
    res.status(result.status === "failed" ? 422 : 200).json(result);
  } finally {
    refreshingSources.delete(sourceKey);
  }
}

export async function getSavedSource(req: Request, res: Response): Promise<void> {
  const sourceKey = req.params["sourceKey"];
  const source = typeof sourceKey === "string" && await youtubeSyncStore.getSourceAccount(sourceKey);
  if (!source) {
    res.status(404).json({ message: "Source not found." });
    return;
  }
  const { historyCursor: _historyCursor, ...details } = source;
  res.json({ source: details });
}

export async function updateSavedSourceProfile(req: Request, res: Response): Promise<void> {
  const sourceKey = req.params["sourceKey"];
  const profile = sourceProfileSchema.safeParse(req.body?.profile);
  if (!profile.success) {
    res.status(400).json({ message: "Enter a source name and review the profile field lengths." });
    return;
  }
  if (typeof sourceKey !== "string" || !(await youtubeSyncStore.updateSourceProfile(sourceKey, profile.data))) {
    res.status(404).json({ message: "Source not found." });
    return;
  }
  res.json({ sourceKey, profile: profile.data });
}

export async function listSourceVideos(
  req: Request,
  res: Response,
): Promise<void> {
  const sourceKey = req.params["sourceKey"];

  if (typeof sourceKey !== "string" || sourceKey.length === 0) {
    res.status(400).json({
      status: "invalid",
      message: "A source key is required.",
    });
    return;
  }

  const source = await youtubeSyncStore.getSourceAccount(sourceKey);

  if (!source) {
    res.status(404).json({
      status: "not-found",
      message: "Source not found.",
    });
    return;
  }

  const videos = await youtubeSyncStore.listSourceVideos(sourceKey);

  res.status(200).json({
    sourceKey,
    videos,
  });
}

export async function getSourceVideo(req: Request, res: Response): Promise<void> {
  const { sourceKey, videoId } = req.params;
  if (typeof sourceKey !== "string" || typeof videoId !== "string" || !sourceKey || !videoId) {
    res.status(400).json({ message: "A source key and video ID are required." });
    return;
  }

  const video = await findSavedSourceVideo(sourceKey, videoId);
  if (!video) {
    res.status(404).json({ message: "Video not found for this source." });
    return;
  }

  res.json({ video });
}

export async function listQuizTopics(req: Request, res: Response): Promise<void> {
  const sourceKey = req.params["sourceKey"];
  if (typeof sourceKey !== "string" || !(await youtubeSyncStore.getSourceAccount(sourceKey))) {
    res.status(404).json({ message: "Source not found." });
    return;
  }

  res.json({ topics: await youtubeSyncStore.listQuizTopics(sourceKey) });
}

export async function listLifeQuizAnalyses(_req: Request, res: Response): Promise<void> {
  res.json({ topics: await youtubeSyncStore.listQuizAnalysisTopics() });
}

export async function getTrackerOverview(_req: Request, res: Response): Promise<void> {
  res.json(await youtubeSyncStore.getTrackerOverview());
}

export async function recordTrackerSession(req: Request, res: Response): Promise<void> {
  const id = z.uuid().safeParse(req.params["sessionId"]);
  if (!id.success) {
    res.status(400).json({ message: "A valid app session ID is required." });
    return;
  }
  await youtubeSyncStore.recordTrackerSession(id.data.toLowerCase());
  res.status(204).end();
}

export async function getLifeQuizAnalysis(req: Request, res: Response): Promise<void> {
  const { sourceKey, videoId } = req.params;
  if (typeof sourceKey !== "string" || typeof videoId !== "string") {
    res.status(400).json({ message: "A source and video are required." });
    return;
  }

  const analysis = await youtubeSyncStore.getQuizAnalysis(sourceKey, videoId);
  if (!analysis) {
    res.status(404).json({ message: "There are no saved quiz results for this topic and source." });
    return;
  }
  res.json(analysis);
}

export async function getSourceQuiz(req: Request, res: Response): Promise<void> {
  const quiz = await loadSourceQuiz(req, res);
  if (quiz) res.json(quiz);
}

export async function startSourceQuizAttempt(req: Request, res: Response): Promise<void> {
  const quiz = await loadSourceQuiz(req, res);
  if (!quiz) return;

  const attemptId = await youtubeSyncStore.startQuizAttempt(quiz);
  if (!attemptId) {
    res.status(409).json({ message: "The approved transcript changed. Start the quiz again." });
    return;
  }

  const { questions, ...details } = quiz;
  const attempt: QuizAttempt = {
    ...details,
    attemptId,
    questions: questions.map(({ prompt, options }) => ({ prompt, options })),
  };
  res.status(201).json(attempt);
}

export async function completeSourceQuizAttempt(req: Request, res: Response): Promise<void> {
  const { sourceKey, videoId, attemptId } = req.params;
  if (
    typeof sourceKey !== "string" || typeof videoId !== "string" ||
    typeof attemptId !== "string" || !sourceKey || !videoId || !attemptId
  ) {
    res.status(400).json({ message: "A source, topic, and quiz attempt are required." });
    return;
  }

  const submission = quizSubmissionSchema.safeParse(req.body);
  if (!submission.success) {
    res.status(400).json({ message: "Select one answer for each quiz question." });
    return;
  }
  const completed = await youtubeSyncStore.completeQuizAttempt(
    sourceKey, videoId, attemptId, submission.data.selectedOptions,
  );
  if (completed.status === "not-found") {
    res.status(404).json({ message: "This quiz attempt is no longer available. Start a new quiz." });
    return;
  }
  if (completed.status === "invalid") {
    res.status(400).json({ message: "Select a valid answer for each quiz question." });
    return;
  }
  res.json(completed.result);
}

async function loadSourceQuiz(req: Request, res: Response): Promise<SourceQuiz | null> {
  const { sourceKey, videoId } = req.params;
  if (typeof sourceKey !== "string" || typeof videoId !== "string" || !sourceKey || !videoId) {
    res.status(400).json({ message: "A source key and topic are required." });
    return null;
  }

  const video = await findSavedSourceVideo(sourceKey, videoId);
  if (!video) {
    res.status(404).json({ message: "Topic not found for this source." });
    return null;
  }
  if (video.status !== "processed" || video.currentVersionId === null) {
    res.status(409).json({ message: "Approve the transcript in Sources or Review before starting a quiz." });
    return null;
  }

  const questions = buildSourceQuiz(video.sourceStatements);
  if (questions.length < 2) {
    res.status(422).json({ message: "This transcript needs more distinct passages to make a quiz. Choose another topic." });
    return null;
  }

  return {
    sourceKey,
    topic: { videoId, title: video.title, publishedAt: video.publishedAt },
    url: video.url,
    versionId: video.currentVersionId,
    questions,
  };
}

async function findSavedSourceVideo(sourceKey: string, videoId: string) {
  const source = await youtubeSyncStore.getSourceAccount(sourceKey);
  return source && (await youtubeSyncStore.listSourceVideos(sourceKey, videoId))[0];
}

export async function deleteSourceVideoTranscript(
  req: Request,
  res: Response,
): Promise<void> {
  const sourceKey = req.params["sourceKey"];
  const videoId = req.params["videoId"];

  if (
    typeof sourceKey !== "string" ||
    sourceKey.length === 0 ||
    typeof videoId !== "string" ||
    videoId.length === 0
  ) {
    res.status(400).json({
      status: "invalid",
      message: "A source key and video ID are required.",
    });
    return;
  }

  const source = await youtubeSyncStore.getSourceAccount(sourceKey);

  if (!source) {
    res.status(404).json({
      status: "not-found",
      message: "Source not found.",
    });
    return;
  }

  const deleted = await youtubeSyncStore.deleteVideoTranscript(videoId, sourceKey);

  if (!deleted) {
    res.status(404).json({
      status: "not-found",
      message: "No saved transcript was found for this video.",
    });
    return;
  }

  res.status(200).json({
    status: "deleted",
    ...deleted,
  });
}

export async function updateSourceVideoStatus(
  req: Request,
  res: Response,
): Promise<void> {
  const sourceKey = req.params["sourceKey"];
  const videoId = req.params["videoId"];
  const body = req.body as {
    status?: YouTubeRecentVideo["status"];
  };

  if (
    typeof sourceKey !== "string" ||
    sourceKey.length === 0 ||
    typeof videoId !== "string" ||
    videoId.length === 0
  ) {
    res.status(400).json({
      status: "invalid",
      message: "A source key and video ID are required.",
    });
    return;
  }

  const validStatuses = ["skipped", "needs-review"] as const;

  if (
    typeof body?.status !== "string" ||
    !validStatuses.includes(body.status as (typeof validStatuses)[number])
  ) {
    res.status(400).json({
      status: "invalid",
      message: "Status can only be changed to skipped or needs-review. Processing outcomes are managed by LENS.",
    });
    return;
  }

  const requestedStatus = body.status as (typeof validStatuses)[number];

  const source = await youtubeSyncStore.getSourceAccount(sourceKey);

  if (!source) {
    res.status(404).json({
      status: "not-found",
      message: "Source not found.",
    });
    return;
  }

  const transition = await youtubeSyncService.changeReviewStatus(
    videoId,
    sourceKey,
    requestedStatus,
  );

  if (transition.status === "not-found") {
    res.status(404).json({
      status: "not-found",
      message: "Video not found for this source.",
    });
    return;
  }

  if (transition.status === "conflict") {
    res.status(409).json({
      status: "conflict",
      message: "This status change is not allowed from the video's current state.",
    });
    return;
  }

  res.status(200).json({
    sourceKey,
    videoId,
    status: transition.video.status,
    video: transition.video,
  });
}

export async function processSourceVideo(
  req: Request,
  res: Response,
): Promise<void> {
  const sourceKey = req.params["sourceKey"];
  const videoId = req.params["videoId"];
  const body = req.body as { transcript?: unknown };

  if (
    typeof sourceKey !== "string" ||
    sourceKey.length === 0 ||
    typeof videoId !== "string" ||
    videoId.length === 0
  ) {
    res.status(400).json({
      status: "invalid",
      message: "A source key and video ID are required.",
    });
    return;
  }

  const source = await youtubeSyncStore.getSourceAccount(sourceKey);

  if (!source) {
    res.status(404).json({
      status: "not-found",
      message: "Source not found.",
    });
    return;
  }

  const transcript = transcriptInputSchema.safeParse(body.transcript);

  if (!transcript.success) {
    res.status(400).json({
      status: "invalid",
      message: "Provide transcript text before processing this video.",
    });
    return;
  }

  const processingService = new VideoProcessingService(
    youtubeSyncStore,
    new TranscriptProcessingAdapter(transcript.data),
  );
  const outcome = await processingService.process(videoId, sourceKey);

  if (outcome.status === "not-found") {
    res.status(404).json({ status: outcome.status, message: "Video not found for this source." });
    return;
  }

  if (outcome.status === "conflict") {
    res.status(409).json({ status: outcome.status, message: "This video cannot be processed in its current state." });
    return;
  }

  if (outcome.status === "failed") {
    res.status(422).json({ ...outcome, sourceKey, videoId });
    return;
  }

  if (outcome.status !== "processed" && outcome.status !== "unchanged") {
    res.status(500).json({ status: "failed", message: "Unexpected processing outcome." });
    return;
  }

  res.status(200).json({
    sourceKey,
    videoId,
    status: outcome.status,
    attemptId: outcome.attemptId,
    versionId: outcome.versionId,
    claimCount: outcome.result.claims.length,
    latestQuizPercentage: await youtubeSyncStore.getLatestQuizPercentage(sourceKey, videoId, outcome.versionId),
  });
}

import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { DatabaseSync } from "node:sqlite";
import type { SourceQuiz } from "../models/source.model";
import { YouTubeSyncStore } from "./youtube-sync.store";
import { buildSourceQuiz } from "./source-quiz.service";
import {
  TranscriptProcessingAdapter,
  VideoProcessingService,
  type VideoProcessingResult,
} from "./video-processing.service";

const result: VideoProcessingResult = {
  provider: "test-fixture", processorVersion: "1", contentHash: "fixture-content-hash",
  claims: [{ text: "A source statement", context: "A test example", startSeconds: 12, endSeconds: 18 }],
};

async function fixture(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), "lens-processing-"));
  const path = join(directory, "test.sqlite");
  const store = new YouTubeSyncStore(path);
  t.after(async () => { await store.close(); await rm(directory, { recursive: true, force: true }); });
  await store.upsertVideo("source-a", {
    videoId: "video-a", title: "Example", url: "https://youtube.com/watch?v=video-a",
    publishedAt: null, status: "needs-review",
  });
  return { store, path };
}

test("persists successful results, timestamps and audit history across reopen", async t => {
  const { store } = await fixture(t);
  const service = new VideoProcessingService(store, { async process() { return result; } });
  assert.equal((await service.process("video-a", "source-a")).status, "processed");
  await store.close();
  const savedVideo = (await store.listSourceVideos("source-a"))[0];
  assert.equal(savedVideo.status, "processed");
  assert.deepEqual(savedVideo.sourceStatements, result.claims);
  const attempts = await store.listProcessingAttempts("video-a", "source-a");
  assert.equal(attempts.length, 1);
  assert.equal(attempts[0].resultJson, null);
  const versions = await store.listContentVersions("video-a", "source-a");
  assert.deepEqual(JSON.parse(String(versions[0].resultJson)), result);
  assert.ok(attempts[0].startedAt);
  assert.ok(attempts[0].finishedAt);
  assert.equal(attempts[0].error, null);
  const unchanged = await service.process("video-a", "source-a");
  assert.equal(unchanged.status, "unchanged");
  assert.equal((await store.listProcessingAttempts("video-a", "source-a")).length, 2);
  assert.equal((await store.listContentVersions("video-a", "source-a")).length, 1);
  const deleted = await store.deleteVideoTranscript("video-a", "source-a");
  assert.deepEqual(deleted, {
    sourceKey: "source-a",
    videoId: "video-a",
    deletedProcessingAttempts: 2,
    deletedContentVersions: 1,
  });
  const clearedVideo = (await store.listSourceVideos("source-a"))[0];
  assert.equal(clearedVideo.status, "needs-review");
  assert.equal(clearedVideo.currentVersionId, null);
  assert.deepEqual(clearedVideo.sourceStatements, []);
  assert.deepEqual(await store.listProcessingAttempts("video-a", "source-a"), []);
  assert.deepEqual(await store.listContentVersions("video-a", "source-a"), []);
  assert.equal(await store.deleteVideoTranscript("video-a", "source-a"), null);
});

test("failure is persisted safely and a retry retains both attempts", async t => {
  const { store } = await fixture(t);
  let fail = true;
  const service = new VideoProcessingService(store, { async process() {
    if (fail) throw new Error("secret-provider-token");
    return result;
  } });
  assert.equal((await service.process("video-a", "source-a")).status, "failed");
  assert.equal((await store.listSourceVideos("source-a"))[0].status, "failed");
  fail = false;
  assert.equal((await service.process("video-a", "source-a")).status, "processed");
  const history = await store.listProcessingAttempts("video-a", "source-a");
  assert.deepEqual(history.map(x => x.status), ["failed", "processed"]);
  assert.equal(history[0].resultJson, null);
  assert.doesNotMatch(String(history[0].error), /secret-provider-token/);
});

test("wrong ownership and missing videos never invoke the adapter or create attempts", async t => {
  const { store } = await fixture(t);
  const service = new VideoProcessingService(store, { async process() { assert.fail("Adapter must not run"); } });
  assert.equal((await service.process("video-a", "source-b")).status, "not-found");
  assert.equal((await service.process("missing", "source-a")).status, "not-found");
  assert.equal((await store.listProcessingAttempts("video-a", "source-a")).length, 0);
  assert.equal((await store.listSourceVideos("source-a"))[0].status, "needs-review");
});

test("concurrent services cannot process the same video twice", async t => {
  const { store, path } = await fixture(t);
  const otherStore = new YouTubeSyncStore(path);
  t.after(() => otherStore.close());
  let release!: () => void;
  let entered!: () => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  const first = new VideoProcessingService(store, { async process() { entered(); await gate; return result; } });
  const second = new VideoProcessingService(otherStore, { async process() { assert.fail("Duplicate processing"); } });
  const pending = first.process("video-a", "source-a");
  await started;
  try {
    assert.equal((await second.process("video-a", "source-a")).status, "conflict");
  } finally { release(); }
  assert.equal((await pending).status, "processed");
});

test("invalid adapter output fails without persisting partial results", async t => {
  const { store } = await fixture(t);
  const service = new VideoProcessingService(store, { async process() {
    return { ...result, claims: [{ ...result.claims[0], startSeconds: 20, endSeconds: 10 }] };
  } });
  assert.equal((await service.process("video-a", "source-a")).status, "failed");
  assert.equal((await store.listProcessingAttempts("video-a", "source-a"))[0].resultJson, null);
});

test("discovered videos must pass the review gate", async t => {
  const { store } = await fixture(t);
  await store.updateVideoStatus("video-a", "source-a", "discovered");
  const service = new VideoProcessingService(store, { async process() { assert.fail("Review required"); } });
  assert.equal((await service.process("video-a", "source-a")).status, "conflict");
});

test("completion rolls back if video state changed and cannot finalize twice", async t => {
  const { store } = await fixture(t);
  const attempt = await store.beginProcessing("video-a", "source-a");
  assert.equal(attempt.status, "started");
  if (attempt.status !== "started") return;
  await store.updateVideoStatus("video-a", "source-a", "needs-review");
  await assert.rejects(store.finishProcessing(attempt.attemptId, result, null));
  assert.equal((await store.listProcessingAttempts("video-a", "source-a"))[0].status, "processing");
  await store.updateVideoStatus("video-a", "source-a", "processing");
  await store.finishProcessing(attempt.attemptId, result, null);
  await assert.rejects(store.finishProcessing(attempt.attemptId, result, null));
});

test("transcript adapter keeps formatting and treats spacing changes as content changes", async () => {
  const text = "\n  A source statement\n\n\twith a continuation.  \n";
  const first = await new TranscriptProcessingAdapter({
    language: "en",
    segments: [{ text, startSeconds: 3, endSeconds: 7 }],
  }).process();
  const same = await new TranscriptProcessingAdapter({
    language: "EN",
    segments: [{ text, startSeconds: 3, endSeconds: 7 }],
  }).process();
  const reformatted = await new TranscriptProcessingAdapter({
    language: "en",
    segments: [{ text: text.trim(), startSeconds: 3, endSeconds: 7 }],
  }).process();

  assert.equal(first.contentHash, same.contentHash);
  assert.notEqual(first.contentHash, reformatted.contentHash);
  assert.equal(first.claims[0]?.text, text);
  assert.equal(first.claims[0]?.startSeconds, 3);
  assert.equal(first.provider, "user-supplied-transcript");
});

test("keeps an exact legacy version and persists a formatting-only edit as one statement", async t => {
  const { store } = await fixture(t);
  const original = "First line\n\n\t Second line";
  const edited = ` \n${original}\n\n${"é ".repeat(25_000)}\n  `;
  const save = (text: string) => new VideoProcessingService(store, new TranscriptProcessingAdapter({
    language: "und", segments: [{ text, startSeconds: null, endSeconds: null }],
  })).process("video-a", "source-a");

  const started = await store.beginProcessing("video-a", "source-a");
  assert.equal(started.status, "started");
  const legacy = await store.finishProcessing(started.attemptId, {
    provider: "user-supplied-transcript",
    processorVersion: "transcript-source-statements-v1",
    contentHash: "legacy-normalized-identity",
    claims: [{ text: original, context: "Transcript language: und", startSeconds: null, endSeconds: null }],
  }, null);
  const unchanged = await save(original);
  assert.equal(unchanged.status, "unchanged");
  assert.equal(unchanged.versionId, legacy.versionId);

  const formattingOnlyEdit = await save(`\n${original}\n`);
  assert.equal(formattingOnlyEdit.status, "processed");
  assert.notEqual(formattingOnlyEdit.versionId, legacy.versionId);

  assert.equal((await save(edited)).status, "processed");
  assert.equal((await save(edited)).status, "unchanged");
  await store.close();
  const [video] = await store.listSourceVideos("source-a");
  assert.equal(video.claimCount, 1);
  assert.equal(video.sourceStatements[0]?.text, edited);
});

test("changed transcript creates a new content version", async t => {
  const { store } = await fixture(t);
  let current = result;
  const service = new VideoProcessingService(store, { async process() { return current; } });

  assert.equal((await service.process("video-a", "source-a")).status, "processed");
  current = { ...result, contentHash: "changed-content-hash", claims: [
    { text: "Changed statement", context: "Changed", startSeconds: null, endSeconds: null },
  ] };
  const changed = await service.process("video-a", "source-a");
  assert.equal(changed.status, "processed");
  assert.equal((await store.listContentVersions("video-a", "source-a")).length, 2);
});

test("stale processing attempts recover to a retryable failure", async t => {
  const { store, path } = await fixture(t);
  const started = await store.beginProcessing("video-a", "source-a");
  assert.equal(started.status, "started");
  await store.close();

  const db = new DatabaseSync(path);
  db.prepare("UPDATE video_processing_attempts SET started_at = ? WHERE video_id = ?")
    .run("2000-01-01T00:00:00.000Z", "video-a");
  db.close();

  const reopened = new YouTubeSyncStore(path);
  t.after(() => reopened.close());
  assert.equal((await reopened.listSourceVideos("source-a"))[0]?.status, "failed");
  const attempts = await reopened.listProcessingAttempts("video-a", "source-a");
  assert.equal(attempts[0]?.status, "failed");
  assert.match(String(attempts[0]?.error), /interrupted/);
});

test("a skipped or actively processing video cannot start another processing attempt", async t => {
  const { store } = await fixture(t);
  assert.equal(await store.transitionVideoStatus("video-a", "source-a", "skipped"), "updated");
  assert.equal((await store.beginProcessing("video-a", "source-a")).status, "conflict");
  assert.equal(await store.transitionVideoStatus("video-a", "source-a", "needs-review"), "updated");
  const attempt = await store.beginProcessing("video-a", "source-a");
  assert.equal(attempt.status, "started");
  assert.equal(await store.transitionVideoStatus("video-a", "source-a", "skipped"), "conflict");
});

test("legacy discovered videos can be skipped and transcript deletion preserves skipping", async t => {
  const { store } = await fixture(t);
  await store.upsertVideo("source-a", {
    videoId: "legacy", title: "Legacy video", url: "https://youtube.com/watch?v=legacy",
    publishedAt: null,
  });
  assert.equal(await store.transitionVideoStatus("legacy", "source-a", "skipped"), "updated");
  assert.equal(await store.transitionVideoStatus("legacy", "source-a", "skipped"), "updated");

  const service = new VideoProcessingService(store, { async process() { return result; } });
  assert.equal((await service.process("video-a", "source-a")).status, "processed");
  assert.equal(await store.transitionVideoStatus("video-a", "source-a", "skipped"), "updated");
  assert.ok(await store.deleteVideoTranscript("video-a", "source-a"));
  const [video] = await store.listSourceVideos("source-a", "video-a");
  assert.equal(video.status, "skipped");
  assert.deepEqual(video.sourceStatements, []);
});

test("quiz questions, distractors, and evidence come from the selected transcript", () => {
  const passages = [
    "A dead battery means the stored electrical energy is too low to start the engine.",
    "An alternator refers to the electrical component that charges the battery while the engine is running.",
    "A parasitic drain is defined as unusual electrical consumption after the ignition is switched off.",
    "Corroded battery terminals increase electrical resistance and reduce the available starting current.",
    "A multimeter can measure resting voltage before attempting to crank the engine.",
    "A load test measures how much battery voltage drops during a controlled discharge.",
    "Cold temperatures can reduce the rate of the chemical reactions inside a battery.",
  ];
  const statements = passages.map((text, index) => ({
    text,
    context: "",
    startSeconds: index * 15,
    endSeconds: index * 15 + 10,
  }));
  const quiz = buildSourceQuiz(statements);
  assert.equal(quiz.length, 5);
  assert.ok(quiz.some(({ prompt }) => prompt.startsWith("How does the source define")));
  assert.ok(quiz.some(({ prompt }) => prompt.startsWith("Which point comes next")));
  assert.ok(quiz.every(({ prompt }) => !prompt.includes("___")));
  assert.deepEqual(buildSourceQuiz([{ ...statements[0], text: "Just a title." }]), []);
  for (const question of quiz) {
    assert.equal(new Set(question.options).size, 3);
    assert.ok(question.options.includes(question.correctAnswer));
    assert.ok(question.evidence.text.includes(question.correctAnswer));
    assert.ok(question.options.every((option) => passages.some((passage) => passage.includes(option))));
    const original = statements.find((statement) => statement.text === question.evidence.text);
    assert.ok(original);
    assert.equal(question.evidence.startSeconds, original.startSeconds);
    assert.equal(question.evidence.endSeconds, original.endSeconds);
  }

  const formatted = `## Battery care\n${passages.map((text) => `- **${text}**`).join("\n")}`;
  const formattedQuiz = buildSourceQuiz([{ ...statements[0], text: formatted }]);
  assert.equal(formattedQuiz.length, 5);
  assert.ok(formattedQuiz.every(({ evidence }) => passages.includes(evidence.text)));
});

test("quiz pairs transcript ideas with complete, comparable answer choices", () => {
  const transcript = [
    "- **Frustration is normal.** Hard work doesn't always give immediate results.",
    "- **Feelings are temporary.** Don't make permanent decisions based on temporary emotions.",
    "- **Calm your mind.** Take a break if needed, but don't abandon your goal.",
    "- **Focus on the goal, not the frustration.**",
    "- **Keep moving forward.** Even small progress matters.",
    "- **Change your approach if necessary.** Persistence doesn't mean repeating what isn't working.",
    "You may be closer to your goal than you think. Don't let a difficult moment decide your future.",
    "Mean repeating.",
  ].join("\n");
  const quiz = buildSourceQuiz([{ text: transcript, context: "", startSeconds: null, endSeconds: null }]);
  assert.equal(quiz.length, 5);
  const decision = quiz.find(({ prompt }) => prompt.includes("Feelings are temporary."));
  assert.ok(decision);
  assert.equal(decision.correctAnswer, "Don't make permanent decisions based on temporary emotions.");
  assert.ok(decision.options.every((option) => /^(?:Don't|Take|Focus|Change)\b/u.test(option)));
  for (const { prompt, options } of quiz) {
    assert.ok(!prompt.includes("___"));
    assert.ok(options.every((option) => /^[A-Z].*[.]$/u.test(option) && transcript.includes(option)));
    assert.ok(!options.includes("Mean repeating."));
  }
  const sets = quiz.map(({ options }) => [...options].sort().join("|"));
  assert.ok(new Set(sets).size >= 3);
});

test("quiz topics are limited to approved and unskipped videos linked to the selected source", async t => {
  const { store } = await fixture(t);
  const processor = new VideoProcessingService(store, { async process() { return result; } });
  assert.deepEqual(await store.listQuizTopics("source-a"), []);
  assert.equal((await processor.process("video-a", "source-a")).status, "processed");
  assert.deepEqual((await store.listQuizTopics("source-a")).map((topic) => topic.videoId), ["video-a"]);
  assert.deepEqual(await store.listQuizTopics("unrelated"), []);

  await store.saveSourceVideo("source-b", {
    videoId: "video-a", title: "Example", url: "https://youtube.com/watch?v=video-a", publishedAt: null,
  });
  assert.deepEqual((await store.listQuizTopics("source-b")).map((topic) => topic.videoId), ["video-a"]);
  await store.transitionVideoStatus("video-a", "source-b", "skipped");
  assert.deepEqual(await store.listQuizTopics("source-a"), []);
  assert.deepEqual(await store.listQuizTopics("source-b"), []);
});

test("quiz scores survive reopening, retry safely, and follow source and transcript deletion", async t => {
  const { store, path } = await fixture(t);
  const [original] = await store.listSourceVideos("source-a");
  for (const sourceKey of ["source-a", "source-b"]) {
    await store.upsertSourceAccount({
      sourceKey, platform: "youtube", sourceType: "channel", externalId: sourceKey,
      url: original.url, status: "active", handle: null, lastCheckedAt: null, lastSuccessfulSyncAt: null,
    });
  }
  await store.saveSourceVideo("source-b", {
    videoId: original.videoId, title: original.title, url: original.url, publishedAt: null,
  });
  const processor = new VideoProcessingService(store, { async process() { return result; } });
  assert.equal((await processor.process("video-a", "source-a")).status, "processed");
  const [video] = await store.listSourceVideos("source-a");
  assert.ok(video.currentVersionId);
  assert.equal(video.latestQuizPercentage, null);
  const quiz: SourceQuiz = {
    sourceKey: "source-a",
    topic: { videoId: video.videoId, title: video.title, publishedAt: video.publishedAt },
    url: video.url,
    versionId: video.currentVersionId,
    questions: [
      {
        prompt: "First question", options: ["First choice", "Second choice"],
        correctAnswer: "First choice", evidence: result.claims[0],
      },
      {
        prompt: "Second question", options: ["First choice", "Second choice"],
        correctAnswer: "Second choice", evidence: result.claims[0],
      },
    ],
  };
  assert.equal(await store.startQuizAttempt({ ...quiz, versionId: quiz.versionId + 100 }), null);
  const attempt = await store.startQuizAttempt(quiz);
  const retake = await store.startQuizAttempt(quiz);
  const linked = await store.startQuizAttempt({ ...quiz, sourceKey: "source-b" });
  assert.ok(attempt && retake && linked);
  assert.notEqual(attempt, retake);
  assert.equal((await store.completeQuizAttempt("source-b", "video-a", attempt, [0, 1])).status, "not-found");
  assert.equal((await store.completeQuizAttempt("source-a", "video-a", attempt, [0, 2])).status, "invalid");
  assert.equal((await store.completeQuizAttempt("source-a", "video-a", attempt, [0])).status, "invalid");
  assert.deepEqual(await store.listQuizAnalysisTopics(), []);
  assert.equal(await store.getQuizAnalysis("source-a", "video-a"), null);

  await store.close();
  const first = await store.completeQuizAttempt("source-a", "video-a", attempt, [0, 0]);
  assert.equal(first.status, "saved");
  assert.equal(first.result.correctCount, 1);
  assert.equal(first.result.questionCount, 2);
  assert.equal((await store.completeQuizAttempt("source-a", "video-a", retake, [1, 0])).status, "saved");
  const linkedScore = await store.completeQuizAttempt("source-b", "video-a", linked, [0, 1]);
  assert.equal(linkedScore.status, "saved");
  assert.equal(linkedScore.result.correctCount, 2);
  assert.ok(await store.startQuizAttempt(quiz));
  assert.equal((await store.listSourceVideos("source-a"))[0].latestQuizPercentage, 0);
  assert.equal((await store.listSourceVideos("source-b"))[0].latestQuizPercentage, 100);

  const tiles = await store.listQuizAnalysisTopics();
  assert.deepEqual(
    tiles.map((tile) => [tile.sourceKey, tile.attemptCount, tile.latestPercentage]).sort(),
    [["source-a", 2, 0], ["source-b", 1, 100]],
  );
  const analysis = await store.getQuizAnalysis("source-a", "video-a");
  assert.ok(analysis);
  assert.equal(analysis.topic.canRetake, true);
  assert.deepEqual(analysis.attempts.map((row) => row.attemptId), [retake, attempt]);
  assert.deepEqual(
    analysis.missedQuestions.map((question) => [question.selectedAnswer, question.correctAnswer, question.evidence.startSeconds]),
    [["Second choice", "First choice", 12], ["First choice", "Second choice", 12]],
  );
  assert.deepEqual((await store.getQuizAnalysis("source-b", "video-a"))?.missedQuestions, []);
  assert.equal(await store.getQuizAnalysis("unrelated", "video-a"), null);

  const editor = new VideoProcessingService(store, {
    async process() { return { ...result, contentHash: "edited-transcript" }; },
  });
  const edited = await editor.process("video-a", "source-a");
  assert.equal(edited.status, "processed");
  assert.notEqual(edited.versionId, quiz.versionId);
  assert.equal((await store.listSourceVideos("source-a"))[0].latestQuizPercentage, null);
  assert.equal(await store.getLatestQuizPercentage("source-a", "video-a", edited.versionId), null);
  const historical = await store.getQuizAnalysis("source-a", "video-a");
  assert.equal(historical?.topic.versionId, quiz.versionId);
  assert.equal(historical?.topic.canRetake, false);
  const restored = await processor.process("video-a", "source-a");
  assert.equal(restored.status, "unchanged");
  assert.equal(restored.versionId, quiz.versionId);
  assert.equal(await store.getLatestQuizPercentage("source-a", "video-a", restored.versionId), 0);

  await store.close();
  assert.deepEqual(await store.completeQuizAttempt("source-a", "video-a", attempt, [0, 1]), first);
  const reader = new DatabaseSync(path, { readOnly: true });
  t.after(() => reader.close());
  assert.deepEqual(
    reader.prepare(`SELECT correct_count, version_id, topic_title
      FROM quiz_attempts WHERE source_key = ? AND completed_at IS NOT NULL ORDER BY correct_count`)
      .all("source-a").map((row) => [row.correct_count, row.version_id, row.topic_title]),
    [[0, quiz.versionId, video.title], [1, quiz.versionId, video.title]],
  );
  assert.ok(await store.deleteSource("source-a"));
  assert.equal(await store.getQuizAnalysis("source-a", "video-a"), null);
  assert.equal((await store.completeQuizAttempt("source-a", "video-a", attempt, [0, 0])).status, "not-found");
  assert.deepEqual(await store.completeQuizAttempt("source-b", "video-a", linked, [0, 1]), linkedScore);
  assert.ok(await store.deleteVideoTranscript("video-a", "source-b"));
  assert.equal((await store.completeQuizAttempt("source-b", "video-a", linked, [0, 1])).status, "not-found");
  assert.equal((await store.listSourceVideos("source-b"))[0].latestQuizPercentage, null);
  assert.deepEqual(await store.listQuizAnalysisTopics(), []);
});

test("Tracker preserves prior visits separately and deduplicates linked video activity", async t => {
  const { store, path } = await fixture(t);
  const now = new Date();
  const yesterday = new Date(now.getTime() - 86_400_000);
  const older = new Date(now.getTime() - 40 * 86_400_000);
  const todayDate = now.toISOString().slice(0, 10);
  const yesterdayDate = yesterday.toISOString().slice(0, 10);

  const legacy = new DatabaseSync(path);
  try {
    const insert = legacy.prepare("INSERT INTO tracker_sessions (id, started_at) VALUES (?, ?)");
    insert.run("older-session", older.toISOString());
    insert.run("current-session", yesterday.toISOString());
  } finally {
    legacy.close();
  }

  const [original] = await store.listSourceVideos("source-a");
  for (const sourceKey of ["source-a", "source-b"]) {
    await store.upsertSourceAccount({
      sourceKey, platform: "youtube", sourceType: "channel", externalId: sourceKey,
      url: original.url, status: "active", handle: null, lastCheckedAt: null, lastSuccessfulSyncAt: null,
    });
  }
  const video = { ...original, discoveredAt: yesterday.toISOString(), status: "needs-review" as const };
  await store.upsertVideo("source-a", video);
  await store.saveSourceVideo("source-b", video);
  await store.saveSourceVideo("source-b", { ...video, videoId: "undated", discoveredAt: undefined });
  await store.transitionVideoStatus("undated", "source-b", "skipped");

  const processor = new VideoProcessingService(store, { async process() { return result; } });
  assert.equal((await processor.process("video-a", "source-a")).status, "processed");
  const editor = new VideoProcessingService(store, {
    async process() { return { ...result, contentHash: "tracker-second-review" }; },
  });
  const revised = await editor.process("video-a", "source-a");
  assert.equal(revised.status, "processed");
  assert.ok(revised.versionId);
  const quiz: SourceQuiz = {
    sourceKey: "source-a",
    topic: { videoId: video.videoId, title: video.title, publishedAt: video.publishedAt },
    url: video.url,
    versionId: revised.versionId,
    questions: ["Takeaway", "Next step"].map((prompt) => ({
      prompt, options: ["First choice", "Second choice"],
      correctAnswer: "First choice", evidence: result.claims[0],
    })),
  };
  const attemptId = await store.startQuizAttempt(quiz);
  assert.ok(attemptId);
  assert.equal((await store.completeQuizAttempt("source-a", video.videoId, attemptId, [0, 1])).status, "saved");
  assert.ok(await store.startQuizAttempt(quiz));

  await store.close();
  const tracker = await store.getTrackerOverview();
  assert.equal(tracker.priorBrowserVisits, 2);
  assert.deepEqual(tracker.totals, { sessions: 0, discovered: 2, reviewed: 1, quizzes: 1 });
  assert.deepEqual(tracker.library, {
    sources: 2, discovered: 0, needsReview: 0, processed: 1, skipped: 1, processing: 0, failed: 0,
  });
  assert.equal(tracker.days.length, 30);
  assert.deepEqual(tracker.days.find(({ date }) => date === yesterdayDate), {
    date: yesterdayDate, sessions: 0, discovered: 1, reviewed: 0, quizzes: 0,
  });
  assert.deepEqual(tracker.days.find(({ date }) => date === todayDate), {
    date: todayDate, sessions: 0, discovered: 0, reviewed: 1, quizzes: 1,
  });

  assert.ok(await store.deleteSource("source-a"));
  assert.deepEqual((await store.getTrackerOverview()).totals, {
    sessions: 0, discovered: 2, reviewed: 1, quizzes: 0,
  });
  assert.ok(await store.deleteVideoTranscript("video-a", "source-b"));
  assert.deepEqual((await store.getTrackerOverview()).totals, {
    sessions: 0, discovered: 2, reviewed: 0, quizzes: 0,
  });
});

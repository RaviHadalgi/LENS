import type { LifeCheckIn, LifeGoal } from "../models/life.model";
import type { SourceVideo } from "../models/source.model";

type LibraryVideo = Pick<SourceVideo, "videoId" | "title" | "url" | "currentVersionId" | "sourceStatements"> & { sourceName: string };

const stopWords = new Set("about after again before being could every from have into just life like make more much only other over really should some than that their them there these they things this those through time very want what when where which while will with would your".split(" "));

function words(text: string): Set<string> {
  return new Set((text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter((word) => !stopWords.has(word)));
}

export function recommendLifeActivities(
  checkIn: LifeCheckIn, goals: Map<number, LifeGoal[]>, videos: LibraryVideo[],
) {
  const context = words(checkIn.answers.join(" "));
  const ranked = [...checkIn.ratings]
    .filter((rating) => rating.desired > rating.current)
    .sort((a, b) => (b.desired - b.current) - (a.desired - a.current))
    .slice(0, 3);
  const usedVideos = new Set<string>();

  return ranked.map((rating) => {
    const goal = goals.get(rating.dimensionId)?.[0];
    const topicWords = [...words([rating.name, goal?.title, goal?.description].filter(Boolean).join(" "))];
    let best: { score: number; video: LibraryVideo; excerpt: string; startSeconds: number | null } | undefined;
    for (const video of videos) {
      if (usedVideos.has(video.videoId)) continue;
      const titleWords = words(video.title ?? "");
      const titleMatches = topicWords.filter((term) => titleWords.has(term)).length;
      for (const statement of video.sourceStatements.slice(0, 100)) {
        const excerpt = statement.text.trim().slice(0, 550);
        const terms = words(excerpt);
        const topicMatches = topicWords.filter((term) => terms.has(term)).length;
        const personalMatches = [...terms].filter((term) => context.has(term)).length;
        if (!topicMatches && (!titleMatches || !personalMatches)) continue;
        const score = topicMatches * 4 + Math.min(titleMatches, 2) + Math.min(personalMatches, 3);
        if (!best || score > best.score) best = { score, video, excerpt, startSeconds: statement.startSeconds };
      }
    }
    if (best) usedVideos.add(best.video.videoId);
    return {
      dimensionId: rating.dimensionId,
      dimensionName: rating.name,
      action: goal ? `Take one manageable step toward “${goal.title}” this week.` : best ?
        "Revisit this passage and choose one idea you can try this week." :
        `Choose one small, realistic action for ${rating.name} this week.`,
      frequency: goal?.frequency ?? null,
      evidence: best ? {
        title: best.video.title ?? "Untitled video",
        sourceName: best.video.sourceName,
        url: best.video.url,
        versionId: best.video.currentVersionId,
        excerpt: best.excerpt,
        startSeconds: best.startSeconds,
      } : null,
    };
  });
}

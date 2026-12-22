export interface TrackerCounts {
  sessions: number;
  discovered: number;
  reviewed: number;
  quizzes: number;
}

export interface TrackerDay extends TrackerCounts {
  date: string;
}

export interface TrackerOverview {
  totals: TrackerCounts;
  days: TrackerDay[];
  library: {
    sources: number;
    discovered: number;
    needsReview: number;
    processed: number;
    skipped: number;
    processing: number;
    failed: number;
  };
}

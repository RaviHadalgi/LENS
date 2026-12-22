import type { QuizResult, SourceQuiz } from "./source.model";

export interface LifeDimensionInput {
  name: string;
  color: string;
}

export interface LifeDimension extends LifeDimensionInput {
  id: number;
  createdAt: string;
  updatedAt: string;
}

export interface QuizAnalysisTopic {
  sourceKey: string;
  sourceName: string;
  videoId: string;
  title: string | null;
  url: string;
  versionId: number;
  latestPercentage: number;
  completedAt: string;
  attemptCount: number;
  canRetake: boolean;
}

export interface QuizAnalysisAttempt extends Pick<
  QuizResult, "attemptId" | "completedAt" | "correctCount" | "questionCount"
> {
  versionId: number;
  percentage: number;
}

export interface QuizAnalysis {
  topic: QuizAnalysisTopic;
  attempts: QuizAnalysisAttempt[];
  missedQuestions: Array<Pick<
    SourceQuiz["questions"][number], "prompt" | "correctAnswer" | "evidence"
  > & { selectedAnswer: string }>;
}

import type { QuizResult, SourceQuiz } from "./source.model";

export interface LifeDimensionInput {
  name: string;
  color: string;
}

export interface LifeDimension extends LifeDimensionInput {
  id: number;
  description: string;
  createdAt: string;
  updatedAt: string;
}

export interface LifeGoalInput {
  title: string;
  type: string;
  frequency: string;
  description: string;
}

export interface LifeGoal extends LifeGoalInput {
  id: number;
  dimensionId: number;
  createdAt: string;
  updatedAt: string;
}

export interface LifeCheckInInput {
  answers: string[];
  ratings: Array<{ dimensionId: number; current: number; desired: number }>;
  sourceKeys: string[];
}

export interface LifeCheckIn extends Omit<LifeCheckInInput, "ratings"> {
  id: number;
  createdAt: string;
  ratings: Array<LifeCheckInInput["ratings"][number] & { name: string }>;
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

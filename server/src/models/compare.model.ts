import type { SourceStatement, SourceVideo } from "./source.model";

export interface CompareVideo extends Pick<SourceVideo, "videoId" | "title" | "url" | "sourceStatements"> {
  versionId: number;
  sourceKeys: string[];
}

export interface ComparePassage extends Pick<SourceStatement, "text" | "startSeconds" | "endSeconds"> {
  id: string;
  title: string | null;
  url: string;
  versionId: number;
  sourceKeys: string[];
}

export interface CompareSource {
  sourceKey: string;
  name: string;
  hasApprovedTranscript: boolean;
  passages: ComparePassage[];
}

export interface CompareAnswer {
  question: string;
  highlights: ComparePassage[];
  sources: CompareSource[];
}

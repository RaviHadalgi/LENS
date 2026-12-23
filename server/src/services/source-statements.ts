import type { SourceStatement } from "../models/source.model";

export function readSourceStatements(stored: string | null): SourceStatement[] {
  if (!stored) return [];
  try {
    const parsed = JSON.parse(stored) as { claims?: unknown } | unknown[] | null;
    const claims = Array.isArray(parsed) ? parsed : parsed?.claims;
    if (!Array.isArray(claims)) return [];
    return claims.flatMap((value): SourceStatement[] => {
      if (!value || typeof value !== "object") return [];
      const { text, context, startSeconds, endSeconds } = value as Record<string, unknown>;
      if (typeof text !== "string") return [];
      return [{
        text,
        context: typeof context === "string" ? context : "",
        startSeconds: typeof startSeconds === "number" ? startSeconds : null,
        endSeconds: typeof endSeconds === "number" ? endSeconds : null,
      }];
    });
  } catch {
    return [];
  }
}

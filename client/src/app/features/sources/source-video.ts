import type { SourceStatement, SourceVideo } from '../../core/services/lens-api.service';

export const maxTranscriptLength = 200_000;

export function getVideoThumbnail(videoId: string): string {
  return `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/mqdefault.jpg`;
}

export function hideBrokenThumbnail(event: Event): void {
  if (event.target instanceof HTMLImageElement) {
    event.target.hidden = true;
  }
}

export function getVideoTitle(title: string | null): string {
  if (!title) return 'Untitled video';

  const withoutHashtags = title
    .replace(/(^|\s)#[\p{L}\p{N}_-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return withoutHashtags || title;
}

export function getEditableTranscript(video: SourceVideo): string {
  return video.sourceStatements
    .map((statement) => statement.text.replace(/\r\n?/g, '\n'))
    .join('\n\n');
}

export function getPreservedTranscriptLanguage(video: SourceVideo): string {
  const context = video.sourceStatements[0]?.context;
  const savedLanguage = context?.match(/^Transcript language:\s*(\S+)$/)?.[1];
  return savedLanguage ?? video.transcriptLanguage ?? 'und';
}

export function getUnchangedTranscriptSegments(
  video: SourceVideo,
  transcript: string,
): SourceStatement[] | undefined {
  return video.sourceStatements.length > 0 && transcript === getEditableTranscript(video)
    ? video.sourceStatements
    : undefined;
}

export function formatStatementTimestamp(
  statement: Pick<SourceStatement, 'startSeconds' | 'endSeconds'>,
): string | null {
  if (statement.startSeconds === null) return null;

  const start = formatSeconds(statement.startSeconds);
  return statement.endSeconds === null ? start : `${start}–${formatSeconds(statement.endSeconds)}`;
}

function formatSeconds(seconds: number): string {
  const totalSeconds = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const remainder = totalSeconds % 60;

  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`
    : `${minutes}:${String(remainder).padStart(2, '0')}`;
}

export function getStatementSourceUrl(
  video: Pick<SourceVideo, 'url'>,
  statement: Pick<SourceStatement, 'startSeconds'>,
): string {
  if (statement.startSeconds === null) return video.url;

  const separator = video.url.includes('?') ? '&' : '?';
  return `${video.url}${separator}t=${Math.floor(statement.startSeconds)}s`;
}

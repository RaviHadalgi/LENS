import { Pipe, type PipeTransform } from '@angular/core';

import type { SourceStatement } from '../../../../core/services/lens-api.service';

const sentences = new Intl.Segmenter(undefined, { granularity: 'sentence' });
const words = new Intl.Segmenter(undefined, { granularity: 'word' });
const commonWords = new Set(
  'and are been but can for from had has have how its just not our out she than that the their them then there these they this those was were what when where which who will with would you your'.split(
    ' ',
  ),
);
const wordsPerExcerpt = 32;
const charactersPerExcerpt = 260;

@Pipe({ name: 'transcriptSummary' })
export class TranscriptSummaryPipe implements PipeTransform {
  transform(statements: readonly SourceStatement[]): SourceStatement[] {
    const passages: { excerpt: SourceStatement; terms: Set<string> }[] = [];
    const frequencies = new Map<string, number>();
    const seen = new Set<string>();

    for (const statement of statements) {
      for (const line of statement.text.split(/[\r\n\u2028\u2029]+/u)) {
        const text = line.trim();
        if (!text || /^(?:\[[^\]]*\]|\([^)]*\))$/u.test(text)) continue;

        for (const { segment } of sentences.segment(text)) {
          const tokens = Array.from(words.segment(segment)).filter((word) => word.isWordLike);
          for (let start = 0; start < tokens.length; start += wordsPerExcerpt) {
            const next = tokens[start + wordsPerExcerpt];
            const passage = segment
              .slice(start === 0 ? 0 : tokens[start].index, next?.index)
              .replace(/\s+/gu, ' ')
              .trim();
            const key = passage.toLowerCase();
            if (seen.has(key)) continue;
            seen.add(key);

            const terms = new Set(
              tokens
                .slice(start, start + wordsPerExcerpt)
                .map((word) => word.segment.toLowerCase())
                .filter((word) => !commonWords.has(word)),
            );
            for (const term of terms) {
              frequencies.set(term, (frequencies.get(term) ?? 0) + 1);
            }

            const clipped = passage.length > charactersPerExcerpt;
            const excerpt = clipped
              ? passage.slice(0, charactersPerExcerpt).replace(/[\uD800-\uDBFF]$/u, '')
              : passage;
            passages.push({
              excerpt: {
                ...statement,
                text: `${start ? '…' : ''}${excerpt}${next || clipped ? '…' : ''}`,
              },
              terms,
            });
          }
        }
      }
    }

    // Choose a prominent passage from each part so the summary covers the whole transcript.
    const count = Math.min(3, Math.ceil(passages.length / 3));
    return Array.from({ length: count }, (_, part) => {
      const start = Math.floor((part * passages.length) / count);
      const end = Math.floor(((part + 1) * passages.length) / count);
      let best = passages[start].excerpt;
      let bestScore = -1;
      for (const { excerpt, terms } of passages.slice(start, end)) {
        let score = 0;
        for (const term of terms) {
          score += Math.min(frequencies.get(term) ?? 0, 4);
        }
        score /= Math.sqrt(terms.size || 1);
        if (score > bestScore) {
          best = excerpt;
          bestScore = score;
        }
      }
      return best;
    });
  }
}

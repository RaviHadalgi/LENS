import { describe, expect, it } from 'vitest';

import { TranscriptSummaryPipe } from './transcript-summary.pipe';

describe('TranscriptSummaryPipe', () => {
  const pipe = new TranscriptSummaryPipe();

  it('keeps excerpts in source order with their timestamps and drops repeated captions', () => {
    const texts = [
      '[Music]',
      'The forest canopy shades the forest floor.',
      'The forest canopy shades the forest floor.',
      'Trees compete for light.',
      'Shaded understory plants need less sunlight.',
      'Mosses grow on rocks.',
      'Collect fallen leaves to support soil decomposition.',
      'Decomposition returns nutrients to the forest soil.',
      'Soil holds the nutrients.',
    ];
    const statements = texts.map((text, index) => ({
      text,
      startSeconds: index * 5,
      endSeconds: null,
      context: '',
    }));
    const excerpts = pipe.transform(statements);

    expect(excerpts).toHaveLength(3);
    expect(
      excerpts.every((excerpt) =>
        statements.some(
          (statement) =>
            statement.text === excerpt.text && statement.startSeconds === excerpt.startSeconds,
        ),
      ),
    ).toBe(true);
    expect(excerpts.map((excerpt) => excerpt.startSeconds)).toEqual([5, 20, 35]);
  });

  it('produces bounded excerpts for unpunctuated captions and skips wordless input', () => {
    const base = { startSeconds: null, endSeconds: null, context: '' };
    expect(pipe.transform([{ ...base, text: '[Applause]\n♪' }])).toEqual([]);
    const text = 'यह एक परीक्षण है जो लंबे प्रतिलेख के शब्दों को संक्षेप में दिखाता है '.repeat(
      200,
    );
    const excerpts = pipe.transform([{ ...base, text }]);
    expect(excerpts).not.toHaveLength(0);
    expect(excerpts.length).toBeLessThanOrEqual(3);
    expect(excerpts.every((excerpt) => excerpt.text.length <= 262)).toBe(true);
    expect(excerpts.every((excerpt) => text.includes(excerpt.text.replace(/…/gu, '')))).toBe(true);
  });
});

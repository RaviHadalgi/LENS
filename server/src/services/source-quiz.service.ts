import type { SourceQuiz, SourceStatement } from "../models/source.model";

type QuizQuestion = SourceQuiz["questions"][number];
type Evidence = QuizQuestion["evidence"];

interface Phrase {
  text: string;
  terms: string[];
  offset: number;
  weight: number;
}

interface Passage {
  evidence: Evidence;
  phrases: Phrase[];
}

const sentenceSegmenter = new Intl.Segmenter(undefined, { granularity: "sentence" });
const wordSegmenter = new Intl.Segmenter(undefined, { granularity: "word" });
const commonWords = new Set(
  "about actually after again also always and are because been before being but can cannot could did does doing each especially for from get going had has have here how into its just like likely make many more most mostly much never not now off often one only other our out really said she should simply some sometimes such than that the their them then there these they thing this those through time two usually very want was were what when where which while who will with without would you your और अगर आज आप एक करना का कि के को क्योंकि जो तो था नहीं पर फिर मैं में यह ये रहा से हम है हैं हो".split(" "),
);
const wordsPerPassage = 26;
const maxPassages = 80;
const maxQuestions = 5;

function normalize(text: string): string {
  return text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
}

function meaningful(word: string): boolean {
  return !commonWords.has(word.toLowerCase()) && (
    (word.length >= 3 && /\p{L}/u.test(word)) ||
    /^[A-Z]{2,}$/u.test(word) ||
    /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(word)
  );
}

function transcriptLines(text: string): string[] {
  return text.split(/\r\n?|\n/gu)
    .filter((line) => !/^\s*#{1,6}\s/u.test(line))
    .map((line) => line
      .replace(/^\s*(?:>|[-*+]\s+|\d+[.)]\s+)/u, "")
      .replace(/\[([^\]]+)\]\([^)]+\)/gu, "$1")
      .replace(/(\*{1,3}|__)(?=\S)(.+?)\1/gu, "$2")
      .replace(/\s+/gu, " ")
      .trim(),
    )
    .filter(Boolean);
}

function collectPassages(statements: readonly SourceStatement[]): Passage[] {
  const passages: Passage[] = [];
  const seen = new Set<string>();
  for (const statement of statements) {
    const sentences = transcriptLines(statement.text).flatMap((line) =>
      Array.from(sentenceSegmenter.segment(line), ({ segment }) => segment),
    );
    for (const segment of sentences) {
      const sentence = segment.trim();
      const words = Array.from(wordSegmenter.segment(sentence)).filter((word) => word.isWordLike);
      const parts = Math.ceil(words.length / wordsPerPassage);
      for (let part = 0; part < parts; part++) {
        const first = Math.floor((part * words.length) / parts);
        const last = Math.floor(((part + 1) * words.length) / parts);
        if (last - first < 6) continue;
        const start = first ? words[first].index : 0;
        const text = sentence.slice(start, words[last]?.index).trimEnd();
        const key = normalize(text);
        if (text.length > 320 || seen.has(key)) continue;

        const phrases: Phrase[] = [];
        for (let i = first + 1; i < last - 1; i++) {
          const left = words[i];
          const right = words[i + 1];
          const join = sentence.slice(left.index + left.segment.length, right.index);
          if (!meaningful(left.segment) || !meaningful(right.segment) || !/^[\s-]*$/u.test(join)) continue;
          const phrase = sentence.slice(left.index, right.index + right.segment.length);
          if (phrase.length > 45) continue;
          phrases.push({
            text: phrase,
            terms: [normalize(left.segment), normalize(right.segment)],
            offset: left.index - start,
            weight: Math.min(12, left.segment.length) + Math.min(12, right.segment.length),
          });
        }
        seen.add(key);
        passages.push({
          evidence: { text, startSeconds: statement.startSeconds, endSeconds: statement.endSeconds },
          phrases: phrases.sort((left, right) => right.weight - left.weight).slice(0, 4),
        });
      }
    }
  }
  return passages.length <= maxPassages ? passages : evenlySample(passages, maxPassages);
}

function evenlySample<T>(items: T[], count: number): T[] {
  return Array.from({ length: count }, (_, index) =>
    items[Math.floor(((index + 0.5) * items.length) / count)],
  );
}

function makeQuestion(
  prompt: string,
  correctAnswer: string,
  alternatives: string[],
  evidence: Evidence,
): QuizQuestion | undefined {
  const used = new Set([normalize(correctAnswer)]);
  const options = [correctAnswer];
  for (const alternative of alternatives) {
    const key = normalize(alternative);
    if (!key || used.has(key)) continue;
    options.push(alternative);
    used.add(key);
    if (options.length === 3) break;
  }
  if (options.length < 3) return;
  const correctIndex = Math.floor(Math.random() * options.length);
  [options[0], options[correctIndex]] = [options[correctIndex], options[0]];
  return { prompt, correctAnswer, options, evidence };
}

export function buildSourceQuiz(statements: readonly SourceStatement[]): QuizQuestion[] {
  const passages = collectPassages(statements);
  const definitions = passages.flatMap(({ evidence }) => {
    const match = evidence.text.match(/^(.{2,65}?)\s+(?:means|refers to|is defined as)\s+(.{8,145})[.!?।]?$/iu);
    if (!match || /^(?:it|this|that|which|they)\b/iu.test(match[1])) return [];
    const [, term, explanation] = match;
    return [{ term, explanation: explanation.replace(/[.!?।]$/u, ""), evidence }];
  });
  const explanationQuestions = definitions.flatMap(({ term, explanation, evidence }) => {
    const alternatives = definitions.filter((item) => item.evidence !== evidence).map((item) => item.explanation);
    const question = makeQuestion(`How does the source define “${term}”?`, explanation, alternatives, evidence);
    return question ? [question] : [];
  }).slice(0, 2);
  const definitionEvidence = new Set(explanationQuestions.map((question) => question.evidence));
  const completions = passages.flatMap((passage, index) => {
    if (definitionEvidence.has(passage.evidence)) return [];
    const otherPhrases = [...passages.slice(index + 1), ...passages.slice(0, index)]
      .flatMap((other) => other.phrases);
    const normalizedText = normalize(passage.evidence.text);
    for (const phrase of passage.phrases) {
      const text = passage.evidence.text;
      const prompt = `${text.slice(0, phrase.offset)}___${text.slice(phrase.offset + phrase.text.length)}`;
      if (normalize(prompt).includes(normalize(phrase.text))) continue;
      const alternatives = otherPhrases
        .filter((other) =>
          !other.terms.some((term) => phrase.terms.includes(term)) &&
          !normalizedText.includes(normalize(other.text)),
        )
        .map((other) => other.text);
      const question = makeQuestion(prompt, phrase.text, alternatives, passage.evidence);
      if (question) return [question];
    }
    return [];
  });

  const count = Math.min(completions.length, maxQuestions - explanationQuestions.length);
  return [...explanationQuestions, ...evenlySample(completions, count)];
}

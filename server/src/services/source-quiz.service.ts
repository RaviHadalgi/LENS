import type { SourceQuiz, SourceStatement } from "../models/source.model";

type QuizQuestion = SourceQuiz["questions"][number];
type Evidence = QuizQuestion["evidence"];

interface Passage {
  evidence: Evidence;
  line: number;
  position: number;
  heading: string;
  leadIn: string;
  advice: boolean;
}

interface QuestionContext {
  text: string;
  line: number;
  kind: "paired" | "heading" | "next";
}

const sentences = new Intl.Segmenter(undefined, { granularity: "sentence" });
const words = new Intl.Segmenter(undefined, { granularity: "word" });
const maxQuestions = 5;
const maxPassages = 80;
const genericHeading = /^(?:key (?:notes|points)|core idea|conclusion|summary|final takeaway|remember this)$/iu;
const adviceOpening = /^(?:do(?: not|n['’]t)|never|avoid|take|keep|focus|change|give|make|maintain|appreciate|pause|consider|use|try|spend|remember|let)\b/iu;

function normalize(text: string): string {
  return text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
}

function cleanLine(line: string): string {
  return line
    .replace(/^\s*(?:#{1,6}\s+|>\s*|[-*+]\s+|\d+[.)]\s+)/u, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/gu, "$1")
    .replace(/(\*{1,3}|__)(?=\S)(.+?)\1/gu, "$2")
    .replace(/\s+/gu, " ")
    .trim();
}

function wordCount(text: string): number {
  return Array.from(words.segment(text)).filter((word) => word.isWordLike).length;
}

function isStandalone(text: string): boolean {
  return text.length <= 250 && /[.!।。]$/u.test(text) && !/[.]{2,}$|→/u.test(text) &&
    !/^(?:and|but|because|this|that|they|it)\b/iu.test(text) &&
    !/\b(?:and|or|but|to|with|of|that)[.!]$/iu.test(text) &&
    wordCount(text) >= 4;
}

function collectPassages(statements: readonly SourceStatement[]): Passage[] {
  const passages: Passage[] = [];
  const seen = new Set<string>();
  let lineNumber = 0;
  let position = 0;
  for (const { text, startSeconds, endSeconds } of statements) {
    let heading = "";
    for (const line of text.split(/\r\n?|\n/gu)) {
      lineNumber++;
      const cleaned = cleanLine(line);
      if (!cleaned) continue;
      const headingLine = /^\s*#{1,6}\s/u.test(line) ||
        (!/[.!?।。]$/u.test(cleaned) && wordCount(cleaned) <= 8);
      if (headingLine) {
        heading = cleaned.length <= 90 && !genericHeading.test(cleaned) ? cleaned : "";
        continue;
      }

      let leadIn = "";
      for (const { segment } of sentences.segment(cleaned)) {
        position++;
        const sentence = segment.trim();
        const key = normalize(sentence);
        if (isStandalone(sentence) && !seen.has(key)) {
          passages.push({
            evidence: { text: sentence, startSeconds, endSeconds },
            line: lineNumber,
            position,
            heading,
            leadIn,
            advice: adviceOpening.test(sentence),
          });
          seen.add(key);
        }
        leadIn = sentence.length <= 140 && wordCount(sentence) >= 3 ? sentence : "";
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

function statementQuestion(
  passage: Passage,
  context: QuestionContext,
  passages: Passage[],
  answerUses: Map<string, number>,
): QuizQuestion | undefined {
  const contextKey = normalize(context.text);
  const answer = passage.evidence.text;
  const length = wordCount(answer);
  const candidates = passages
    .filter((other) => other.line !== passage.line && other.line !== context.line &&
      (context.kind !== "heading" || other.heading !== passage.heading) &&
      normalize(other.evidence.text) !== contextKey)
    .map((other) => ({
      text: other.evidence.text,
      differentForm: Number(other.advice !== passage.advice),
      distance: Math.abs(wordCount(other.evidence.text) - length) +
        4 * (answerUses.get(other.evidence.text) ?? 0),
    }))
    .sort((left, right) => left.differentForm - right.differentForm || left.distance - right.distance);
  const excerpt = context.text;
  const prompt = context.kind === "heading"
    ? `Which takeaway does the source give under “${excerpt}”?`
    : context.kind === "paired"
      ? `Which takeaway does the source pair with “${excerpt}”?`
      : `Which point comes next in the source after “${excerpt}”?`;
  return makeQuestion(prompt, answer, candidates.map((candidate) => candidate.text), passage.evidence);
}

export function buildSourceQuiz(statements: readonly SourceStatement[]): QuizQuestion[] {
  const passages = collectPassages(statements);
  const definitions = passages.flatMap(({ evidence }) => {
    const match = evidence.text.match(/^(.{2,65}?)\s+(?:means|refers to|is defined as)\s+(.{8,145})[.!।。]$/iu);
    if (!match) return [];
    const [, term, explanation] = match;
    return [{ term, explanation, evidence }];
  });
  const questions: QuizQuestion[] = [];
  const usedEvidence = new Set<Evidence>();
  const answerUses = new Map<string, number>();
  const add = (question: QuizQuestion | undefined) => {
    if (!question || questions.length === maxQuestions || usedEvidence.has(question.evidence)) return;
    questions.push(question);
    usedEvidence.add(question.evidence);
    for (const option of question.options) answerUses.set(option, (answerUses.get(option) ?? 0) + 1);
  };

  for (const { term, explanation, evidence } of definitions.slice(0, 2)) {
    const alternatives = definitions.filter((item) => item.evidence !== evidence)
      .map((item) => item.explanation)
      .sort((left, right) => Math.abs(left.length - explanation.length) - Math.abs(right.length - explanation.length));
    add(makeQuestion(`How does the source define “${term}”?`, explanation, alternatives, evidence));
  }

  const paired = passages.filter((passage) => passage.leadIn && !usedEvidence.has(passage.evidence));
  const sample = evenlySample(paired, Math.min(paired.length, maxQuestions - questions.length));
  for (const passage of new Set([...sample, ...paired])) {
    if (questions.length === maxQuestions) break;
    add(statementQuestion(
      passage, { text: passage.leadIn, line: passage.line, kind: "paired" }, passages, answerUses,
    ));
  }

  const usedHeadings = new Set<string>();
  for (const passage of passages) {
    if (questions.length === maxQuestions) break;
    const heading = passage.heading;
    if (!heading || usedHeadings.has(heading) || usedEvidence.has(passage.evidence)) continue;
    const question = statementQuestion(
      passage, { text: heading, line: passage.line, kind: "heading" }, passages, answerUses,
    );
    if (question) {
      add(question);
      usedHeadings.add(heading);
    }
  }

  for (let index = 1; index < passages.length && questions.length < maxQuestions; index++) {
    const passage = passages[index];
    const previous = passages[index - 1];
    const context = previous.evidence.text;
    if (
      usedEvidence.has(passage.evidence) || context.length > 140 ||
      passage.position !== previous.position + 1
    ) continue;
    add(statementQuestion(
      passage, { text: context, line: previous.line, kind: "next" }, passages, answerUses,
    ));
  }
  return questions;
}

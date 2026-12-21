import type { AskSuggestionSource } from "../models/source.model";

const supportedThemes = [
  { name: "cars", pattern: /\b(?:cars?|automotive|automobiles?|car(?:reviews?|maintenance|tips)|electric vehicles?)\b/i },
  { name: "dating and relationships", pattern: /\b(?:relationships?(?:advice|tips)?|dating(?:advice|tips)?|marriage|marry|first dates?)\b/i },
  { name: "personal finance", pattern: /\b(?:personal\s*finance|budgeting|credit scores?|retirement planning|investing)\b/i },
  { name: "fitness", pattern: /\b(?:strength training|workouts?|fitness(?:tips)?|weightlifting)\b/i },
  { name: "cooking", pattern: /\b(?:recipes?|home cooking|meal prep|cooking(?:tips)?)\b/i },
  { name: "gardening", pattern: /\b(?:gardening(?:tips)?|vegetable gardens?|composting)\b/i },
  { name: "software development", pattern: /\b(?:software development|programming|typescript|web development|coding(?:tips)?)\b/i },
];
const dateOnlyTitle = /^(?:january|february|march|april|may|june|july|august|september|october|november|december)\s+\d{1,2}(?:,?\s+\d{4})?$/i;
const maxSuggestions = 4;

interface AskSuggestion {
  title: string;
  description: string;
}

function shorten(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const prefix = text.slice(0, limit).replace(/[\uD800-\uDBFF]$/u, "");
  const lastSpace = prefix.lastIndexOf(" ");
  return `${lastSpace > limit / 2 ? prefix.slice(0, lastSpace) : prefix}…`;
}

function cleanTitle(title: string): string {
  return title
    .replace(/https?:\/\/\S+/giu, "")
    .replace(/(^|\s)#[\p{L}\p{N}_-]+/gu, " ")
    .replace(/^[^\p{L}\p{N}"'“‘]+/u, "")
    .replace(/\s+/gu, " ")
    .replace(/[\s|!:–—-]+$/u, "")
    .trim();
}

function questionForTitle(title: string): string {
  const questionEnd = title.search(/[?？]/u);
  if (questionEnd > 0 && questionEnd < 105) return title.slice(0, questionEnd + 1);

  const instruction = title.match(/^how to\s+(.+)$/i)?.[1];
  if (instruction && instruction.length <= 99) {
    const subject = /\b(?:you|your|yours|yourself)\b/i.test(instruction) ? "you" : "I";
    return `How do ${subject} ${instruction.replace(/\.$/, "")}?`;
  }

  return `What are the main takeaways from “${shorten(title, 92)}”?`;
}

export function buildAskSuggestions(sources: AskSuggestionSource[]): AskSuggestion[] {
  const suggestions: AskSuggestion[] = [];
  const seen = new Set<string>();
  const add = (title: string, description: string) => {
    const key = title.toLowerCase().normalize("NFKC").replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
    if (suggestions.length === maxSuggestions || !key || seen.has(key)) return;
    suggestions.push({ title, description });
    seen.add(key);
  };

  const themes = supportedThemes
    .map((theme) => {
      const matches = sources.filter(({ name, titles }) =>
        [name ?? "", ...titles].some((text) => theme.pattern.test(text)),
      );
      return { ...theme, matches };
    })
    .filter(({ matches }) => matches.length > 0)
    .sort((left, right) => right.matches.length - left.matches.length);

  for (const { name, matches } of themes.slice(0, 2)) {
    const sourceName = matches[0].name;
    const description = matches.length > 1
      ? `From ${matches.length} saved sources`
      : sourceName ? `From ${shorten(sourceName, 60)}` : "From a saved source";
    add(`What do my sources say about ${name}?`, description);
  }

  const titlesBySource = sources.map(({ name, titles }) => ({
    name,
    titles: [...new Set(titles.map(cleanTitle))]
      .filter((title) => /\p{L}/u.test(title) && !dateOnlyTitle.test(title)),
  }));
  const longestList = titlesBySource.reduce((longest, { titles }) => Math.max(longest, titles.length), 0);
  for (let index = 0; index < longestList && suggestions.length < maxSuggestions; index++) {
    for (const { name, titles } of titlesBySource) {
      const title = titles[index];
      if (title) add(questionForTitle(title), name ? `From ${shorten(name, 60)}` : "From a saved video");
    }
  }

  for (const { name, titles } of titlesBySource) {
    if (name && titles.length === 0) {
      add(`What topics are covered by ${shorten(name, 76)}?`, "From your saved sources");
    }
  }
  return suggestions;
}

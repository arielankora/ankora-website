import { normalizeName, type NameCandidate } from "@/lib/name-match";

// 12.12.2026, stage 2 of the extraction quality plan: a task proposal that
// may be an open task of the client already ("אולי כבר קיימת משימה").
//
// A task title is a sentence, not a name, so lib/name-match.ts (one name's
// words all in the other's) is too strict for it: "לשלוח לדקלה את טבלת
// השכר" and "שליחת טבלת השכר לדקלה" are one task. Here the two titles are
// compared by their words: small words left out, a Hebrew word matched
// with or without its one or two prefix letters (ו, ה, ל, ב, מ, ש, כ), a
// long word with a one-letter typo. Two titles are similar when at least
// two words are shared and the shared words are at least 60% of both
// (Dice), or when they are the same after normalising.
//
// It only flags. The reviewer opens the open task and decides ("כבר
// טופלה" closes the proposal without a second task), so a near miss costs
// a look, not a lost task.

const STOP = new Set([
  "את", "של", "עם", "על", "אל", "גם", "או", "מול", "לגבי", "עבור", "כל", "זה", "זו", "הזה", "הזו", "שלו", "שלה", "שלהם", "ל", "ה", "ו", "ב", "מ", "ש",
  "a", "an", "the", "to", "for", "of", "and", "with", "on", "in", "about", "re",
]);
const PREFIX = /^[והלבמשכ]/;

export const TASK_SIMILARITY_MIN = 0.6;

/// The words of a title that say what it is, normalised.
export function taskTitleWords(title: string): string[] {
  return normalizeName(title)
    .split(" ")
    .filter((w) => w.length >= 2 && !STOP.has(w));
}

/// A word and what it is without its prefix letters ("ולדקלה" is also
/// "לדקלה" and "דקלה"), keeping at least three letters.
function stems(w: string): string[] {
  const out = [w];
  let s = w;
  for (let i = 0; i < 2 && PREFIX.test(s) && s.length - 1 >= 3; i++) {
    s = s.slice(1);
    out.push(s);
  }
  return out;
}

function oneEdit(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
      continue;
    }
    if (++edits > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else {
      i++;
      j++;
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

function sameWord(a: string, b: string): boolean {
  if (a === b) return true;
  const sb = new Set(stems(b));
  if (stems(a).some((s) => sb.has(s))) return true;
  return a.length >= 6 && b.length >= 6 && oneEdit(a, b);
}

/// How alike two task titles are, 0 to 1 (Dice over their words), and how
/// many words they share.
export function taskTitleSimilarity(a: string, b: string): { score: number; shared: number } {
  const wa = taskTitleWords(a);
  const wb = taskTitleWords(b);
  if (wa.length === 0 || wb.length === 0) return { score: 0, shared: 0 };
  if (wa.join(" ") === wb.join(" ")) return { score: 1, shared: wa.length };
  const used = new Array(wb.length).fill(false);
  let shared = 0;
  for (const w of wa) {
    const k = wb.findIndex((x, i) => !used[i] && sameWord(w, x));
    if (k >= 0) {
      used[k] = true;
      shared++;
    }
  }
  return { score: (2 * shared) / (wa.length + wb.length), shared };
}

export function taskTitlesSimilar(a: string, b: string): boolean {
  const { score, shared } = taskTitleSimilarity(a, b);
  return score === 1 || (shared >= 2 && score >= TASK_SIMILARITY_MIN);
}

/// The open tasks a proposed title may be, most alike first.
export function findTaskTitleMatches(title: string, tasks: NameCandidate[], limit = 3): NameCandidate[] {
  return tasks
    .map((t) => ({ t, s: taskTitleSimilarity(title, t.name) }))
    .filter(({ t }) => taskTitlesSimilar(title, t.name))
    .sort((x, y) => y.s.score - x.s.score)
    .slice(0, limit)
    .map(({ t }) => ({ id: t.id, name: t.name }));
}

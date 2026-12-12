// The client file as one document, in the order of Hadas's file
// (claude/org-brain-spec-2026-10-12.md, 6.1). Pure: the domain gathers
// the data, this shapes it, and the same shape is drawn by the read view
// and written out as Markdown for the export and for Claude.
//
// Every item carries its own trust: a status that is not "confirmed" is
// written next to it with what would close it, and its sources are
// written after it in Hadas's notation, "[S1 08:13]". A reader never has
// to look anywhere else to know how far to rely on a line.

import { CHANGES_GROUP } from "@/lib/client-file-sections";
import { KNOWLEDGE_STATUS_LABELS, type KnowledgeStatusLike } from "@/lib/knowledge";

export type DocItem = {
  /// The line itself.
  text: string;
  /// Secondary details, joined with " · ".
  details?: (string | null | undefined)[];
  status?: KnowledgeStatusLike;
  toResolve?: string | null;
  sources?: string[];
  doNotDisclose?: string | null;
  /// Spec 3.1: shown to the client in the portal, and who keeps it right.
  clientVisible?: boolean;
  owner?: string | null;
  /// Spec 3.1: where it lives in the team's other registers ("RAID-002").
  refs?: string[];
  /// The item's id, printed in Claude's version only, so a proposal can
  /// name the item it changes (action SUPERSEDE, targetId).
  ref?: string;
};

export type DocSection = {
  /// "1", "7.2", or "" for the unnumbered ones.
  number: string;
  title: string;
  /// Optional sub-groups (preferences by topic). Items without a group
  /// come first.
  items: (DocItem & { group?: string })[];
  /// What to write when there is nothing, so a reader can tell "nothing
  /// known" from "section forgotten".
  empty: string;
};

export type ClientFileDoc = {
  clientName: string;
  generatedAt: Date;
  /// "staff": everything this person may see. "ai": no contact details and
  /// nothing sensitive (spec 6.3).
  audience: "staff" | "ai";
  sections: DocSection[];
  /// The control line (spec 7.6), in parts. Absent in older callers.
  control?: { text: string; warn: boolean }[];
  legend: { code: string; title: string; details: string }[];
};

export const HOW_TO_READ =
  'כל שורה מסומנת לפי מה שידוע עליה. בלי סימון: מאושר, הלקוח או ספק שלו אמר או הראה במפורש. "לא ודאי" ו"חסר" מופיעים ליד הפריט, עם מה שיסגור אותו. המקורות כתובים בסוגריים, למשל [S1 08:13], ומוסברים במקרא בסוף.';

function statusNote(item: DocItem): string | null {
  if (!item.status || item.status === "CONFIRMED") return null;
  const label = KNOWLEDGE_STATUS_LABELS[item.status];
  return item.toResolve ? `${label}: ${item.toResolve}` : label;
}

/// One item as plain text, the way it is written in Markdown and read
/// aloud: the line, its details, its status, its sources.
/// What a line may leave out (17.11.2026, the brief): the source codes,
/// which mean nothing without the legend the full file carries, and the
/// owner, which a short question or message does not need.
export type ItemLineOptions = { sources?: boolean; owner?: boolean };

export function itemLine(item: DocItem, withRef = false, opts: ItemLineOptions = {}): string {
  const parts = [item.text.trim()];
  const details = (item.details ?? []).filter((d): d is string => !!d && !!d.trim());
  if (details.length) parts.push(`(${details.join(" · ")})`);
  const status = statusNote(item);
  if (status) parts.push(`**${status}**`);
  if (item.doNotDisclose) parts.push(`**לא לספר: ${item.doNotDisclose}**`);
  const kept = [item.clientVisible ? "גלוי ללקוח" : null, item.owner && opts.owner !== false ? `בעלים: ${item.owner}` : null, item.refs?.length ? `הפניות: ${item.refs.join(", ")}` : null].filter(Boolean);
  if (kept.length) parts.push(`{${kept.join(" · ")}}`);
  if (item.sources?.length && opts.sources !== false) parts.push(`[${item.sources.join(", ")}]`);
  if (withRef && item.ref) parts.push(`(id: ${item.ref})`);
  return parts.join(" ");
}

function dateLabel(d: Date): string {
  return new Intl.DateTimeFormat("he-IL", { day: "numeric", month: "numeric", year: "numeric", timeZone: "Asia/Jerusalem" }).format(d);
}

/// Line breaks inside a single item would break the list; they become
/// spaces. Nothing else is touched: this is text for people and for
/// Claude, not HTML.
function oneLine(s: string): string {
  return s.replace(/\s*\n+\s*/g, " ");
}

/// How many of the latest batches Claude's version of section 16 keeps.
export const AI_LOG_BATCHES = 5;

/// An item's name in section 15: its first words, enough to know it. The
/// item is in full in its own section, by the same id (9.12.2026: section
/// 15 repeated each long note in full, 11% of a large file).
const SHORT_NAME_CHARS = 80;
function shortName(text: string): string {
  if (text.length <= SHORT_NAME_CHARS) return text;
  const cut = text.slice(0, SHORT_NAME_CHARS);
  const space = cut.lastIndexOf(" ");
  return `${space > SHORT_NAME_CHARS / 2 ? cut.slice(0, space) : cut}…`;
}

/// Claude's version is read whole on every call, so it says each thing
/// once (2.12.2026, 30% of what Ankora sent Claude): section 15 names the
/// items and points to their own section, which has them in full; the
/// owner most items share is said once at the top; the log keeps the
/// latest batches only (get_client_changes has the rest); and the legend
/// lists only the sources the file cites.
function forAi(doc: ClientFileDoc): { sections: DocSection[]; legend: ClientFileDoc["legend"]; defaultOwner: string | null } {
  const counts = new Map<string, number>();
  for (const s of doc.sections) for (const i of s.items) if (i.owner) counts.set(i.owner, (counts.get(i.owner) ?? 0) + 1);
  const top = [...counts].sort((a, b) => b[1] - a[1])[0];
  const defaultOwner = top && top[1] > 1 ? top[0] : null;
  const sections = doc.sections.map((s) => {
    let items = s.items.map((i) => (defaultOwner && i.owner === defaultOwner ? { ...i, owner: null } : i));
    if (s.number === "15") {
      items = items.map((i) => ({ text: shortName(i.text), details: (i.details ?? []).slice(0, 1), status: i.status, ref: i.ref }));
    }
    if (s.number === "16") {
      const batches = items.filter((i) => i.group !== CHANGES_GROUP);
      items = batches.slice(0, AI_LOG_BATCHES);
    }
    return { ...s, items };
  });
  const cited = new Set(sections.flatMap((s) => s.items.flatMap((i) => (i.sources ?? []).map((x) => x.split(" ")[0]))));
  return { sections, legend: doc.legend.filter((l) => cited.has(l.code)), defaultOwner };
}

export function toMarkdown(doc: ClientFileDoc): string {
  const ai = doc.audience === "ai";
  const { sections, legend, defaultOwner } = ai ? forAi(doc) : { sections: doc.sections, legend: doc.legend, defaultOwner: null };
  const out: string[] = [];
  out.push(`# תיק לקוח: ${doc.clientName}`);
  out.push("");
  out.push(`הופק ב-${dateLabel(doc.generatedAt)}${ai ? ". גרסה ל-Claude: בלי פרטי קשר ובלי פריטים רגישים." : "."}`);
  if (doc.control?.length) {
    out.push("");
    out.push(`**בקרה:** ${doc.control.map((p) => p.text).join(" · ")}`);
  }
  out.push("");
  out.push("## איך לקרוא את התיק");
  out.push("");
  out.push(HOW_TO_READ);
  if (ai) {
    out.push("");
    out.push(
      `${defaultOwner ? `בעלים של כל פריט: ${defaultOwner}, אלא אם כתוב בפריט בעלים אחר. ` : ""}סעיף 15 רק מונה את הפריטים, ואת כל אחד מהם במלואו (עם מה שיסגור אותו) כתוב בסעיף שלו. יומן העדכונים מציג את ${AI_LOG_BATCHES} האצוות האחרונות, והמקרא רק את המקורות שהתיק מזכיר; השאר ב-get_client_changes.`
    );
  }
  for (const section of sections) {
    out.push("");
    out.push(`## ${section.number ? `${section.number}. ` : ""}${section.title}`);
    out.push("");
    if (section.items.length === 0) {
      out.push(section.empty);
      continue;
    }
    const ungrouped = section.items.filter((i) => !i.group);
    const groups = [...new Set(section.items.filter((i) => i.group).map((i) => i.group!))];
    for (const item of ungrouped) out.push(`- ${oneLine(itemLine(item, ai))}`);
    for (const g of groups) {
      if (ungrouped.length || groups.length > 1) {
        out.push("");
        out.push(`### ${g}`);
        out.push("");
      }
      for (const item of section.items.filter((i) => i.group === g)) out.push(`- ${oneLine(itemLine(item, ai))}`);
    }
  }
  out.push("");
  out.push("## מקרא מקורות");
  out.push("");
  if (legend.length === 0) out.push("אין עדיין מקורות במרשם.");
  for (const s of legend) out.push(`- **${s.code}**: ${oneLine(s.title)}${s.details ? ` (${s.details})` : ""}`);
  out.push("");
  return out.join("\n");
}

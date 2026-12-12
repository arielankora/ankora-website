import type { ClientFileDoc, DocItem } from "@/lib/client-file-document";

// The client cockpit (12.12.2026, Ariel): the client file as a dashboard and
// a map, for showing what Ankora knows about a client and where it came
// from. Pure: it reads the client file the reader may already see
// (buildClientFile, audience "staff"), so it shows nothing the file hides.

/// The map's clusters, by the file's section numbers. "" is the unnumbered
/// notes section. 15 (pending) and 16 (update log) repeat other items and
/// are left out.
export const COCKPIT_CLUSTERS = [
  { key: "people", sections: ["3"] },
  { key: "preferences", sections: ["4"] },
  { key: "requirements", sections: ["5", "14", ""] },
  { key: "rules", sections: ["6"] },
  { key: "processes", sections: ["7.4", "7.5"] },
  { key: "systems", sections: ["7.1", "7.2", "7.3"] },
  { key: "dates", sections: ["10"] },
  { key: "decisions", sections: ["11", "12"] },
  { key: "finance", sections: ["8", "9"] },
  { key: "identity", sections: ["1", "2", "13"] },
] as const;
export type CockpitClusterKey = (typeof COCKPIT_CLUSTERS)[number]["key"];

export type CockpitSource = { code: string; at: string | null; title: string | null; details: string | null };
export type CockpitItemStatus = "CONFIRMED" | "UNCERTAIN" | "MISSING" | "QUESTION";
export type CockpitItem = {
  id: string | null;
  text: string;
  status: CockpitItemStatus;
  sources: CockpitSource[];
  /// Earlier or conflicting versions, as the file prints them.
  history: string[];
  /// The item's other details (why, owner, dates).
  notes: string[];
  toResolve: string | null;
  doNotDisclose: string | null;
};
export type CockpitCluster = {
  key: CockpitClusterKey;
  count: number;
  uncertain: number;
  /// The items worth opening first: with history, then with a timestamped
  /// source, then with any source. At most SAMPLE_SIZE.
  items: CockpitItem[];
};
export type KnowledgeCounts = { total: number; confirmed: number; uncertain: number; questions: number; withHistory: number; timestamped: number; citations: number };

export const SAMPLE_SIZE = 8;
const SOURCE_ITEMS = 15;
const HISTORY_PREFIXES = ["גרסה קודמת", "גרסה אחרת"];

export function parseSourceRef(s: string): { code: string; at: string | null } | null {
  const m = /^(S\d+)(?:\s+(.+))?$/.exec(s.trim());
  return m ? { code: m[1], at: m[2]?.trim() || null } : null;
}

function itemOf(i: DocItem, sectionNumber: string, legend: Map<string, { title: string; details: string }>): CockpitItem {
  const details = (i.details ?? []).filter((d): d is string => !!d && !!d.trim());
  const status: CockpitItemStatus =
    sectionNumber === "13" && !i.status ? "QUESTION" : i.status === "UNCERTAIN" ? "UNCERTAIN" : i.status === "MISSING" ? "MISSING" : "CONFIRMED";
  return {
    id: i.ref ?? null,
    text: i.text,
    status,
    sources: (i.sources ?? [])
      .map(parseSourceRef)
      .filter((r): r is { code: string; at: string | null } => !!r)
      .map((r) => ({ ...r, title: legend.get(r.code)?.title ?? null, details: legend.get(r.code)?.details ?? null })),
    history: details.filter((d) => HISTORY_PREFIXES.some((p) => d.startsWith(p))),
    notes: details.filter((d) => !HISTORY_PREFIXES.some((p) => d.startsWith(p))),
    toResolve: i.toResolve ?? null,
    doNotDisclose: i.doNotDisclose ?? null,
  };
}

const interest = (i: CockpitItem) => (i.history.length ? 4 : 0) + (i.sources.some((s) => s.at) ? 2 : 0) + (i.sources.length ? 1 : 0);

export function cockpitKnowledge(doc: Pick<ClientFileDoc, "sections" | "legend">): {
  clusters: CockpitCluster[];
  counts: KnowledgeCounts;
  topSources: { code: string; title: string; details: string; citations: number; items: { text: string; status: CockpitItemStatus }[] }[];
} {
  const legend = new Map(doc.legend.map((l) => [l.code, { title: l.title, details: l.details }]));
  const bySection = new Map(doc.sections.map((s) => [s.number, s]));
  const all: CockpitItem[] = [];
  const clusters = COCKPIT_CLUSTERS.map(({ key, sections }) => {
    const items = sections.flatMap((n) => (bySection.get(n)?.items ?? []).filter((i) => i.text).map((i) => itemOf(i, n, legend)));
    all.push(...items);
    return {
      key,
      count: items.length,
      uncertain: items.filter((i) => i.status === "UNCERTAIN" || i.status === "MISSING").length,
      items: [...items].sort((a, b) => interest(b) - interest(a)).slice(0, SAMPLE_SIZE),
    };
  });
  const cited = new Map<string, number>();
  for (const i of all) for (const s of new Set(i.sources.map((x) => x.code))) cited.set(s, (cited.get(s) ?? 0) + 1);
  return {
    clusters,
    counts: {
      total: all.length,
      confirmed: all.filter((i) => i.status === "CONFIRMED").length,
      uncertain: all.filter((i) => i.status === "UNCERTAIN" || i.status === "MISSING").length,
      questions: all.filter((i) => i.status === "QUESTION").length,
      withHistory: all.filter((i) => i.history.length > 0).length,
      timestamped: all.reduce((n, i) => n + i.sources.filter((s) => s.at).length, 0),
      citations: all.reduce((n, i) => n + i.sources.length, 0),
    },
    topSources: [...cited.entries()]
      .sort((a, b) => b[1] - a[1] || Number(a[0].slice(1)) - Number(b[0].slice(1)))
      .slice(0, 8)
      .map(([code, citations]) => ({
        code,
        citations,
        title: legend.get(code)?.title ?? code,
        details: legend.get(code)?.details ?? "",
        // What it is cited for, opened under the source (12.12.2026).
        items: all.filter((i) => i.sources.some((s) => s.code === code)).slice(0, SOURCE_ITEMS).map((i) => ({ text: i.text, status: i.status })),
      })),
  };
}

/// What a source is, for the "where it came from" bar. WhatsApp chats are
/// filed as PERSON sources titled "WhatsApp: ..." by the comms extraction;
/// they get their own bucket because that is how people think of them.
export type SourceBucket = "MEETING" | "WHATSAPP" | "EMAIL" | "PERSON" | "DOCUMENT" | "TASK";
export function sourceBucket(s: { kind: string; title: string }): SourceBucket {
  if (/^whatsapp\b/i.test(s.title.trim())) return "WHATSAPP";
  switch (s.kind) {
    case "TRANSCRIPT":
      return "MEETING";
    case "EMAIL":
      return "EMAIL";
    case "TASK":
      return "TASK";
    case "CLIENT_DOCUMENT":
    case "ANKORA_DOCUMENT":
      return "DOCUMENT";
    default:
      return "PERSON";
  }
}

/// Sources per two weeks by when they happened, oldest first, ending with
/// the fortnight that holds `now`. A source with no date of its own is left
/// out: counted on the day it was recorded, a batch imported today read as
/// all the knowledge arriving today (Grantor, 12.12.2026).
export function sourcesByFortnight(sources: { occurredAt: Date | null }[], now: Date, buckets = 12): { start: Date; count: number }[] {
  const day = 86_400_000;
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
  const out = Array.from({ length: buckets }, (_, i) => ({ start: new Date(end - (buckets - i) * 14 * day), count: 0 }));
  for (const s of sources) {
    if (!s.occurredAt) continue;
    const t = s.occurredAt.getTime();
    const idx = buckets - 1 - Math.floor((end - 1 - t) / (14 * day));
    if (idx >= 0 && idx < buckets) out[idx].count++;
  }
  return out;
}

/// Where an open task stands, for "where it is stuck".
export type TaskBucket = "OURS" | "CLIENT" | "THIRD_PARTY" | "APPROVAL";
export function taskBucket(t: { status: string; blockedOn: string | null }): TaskBucket {
  if (t.status === "PENDING_APPROVAL") return "APPROVAL";
  if (t.blockedOn === "CLIENT") return "CLIENT";
  if (t.blockedOn === "SUPPLIER" || t.blockedOn === "OTHER") return "THIRD_PARTY";
  return "OURS";
}

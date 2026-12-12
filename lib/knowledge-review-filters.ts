// Filters on the review screen, "ממתין לאישור"
// (claude/knowledge-review-filters-spec-2026-10-17.md).
//
// Pure, so the server page that filters and the bar that shows the
// choices agree on one definition of "kind" and "needs attention".
// The filter lives in the URL: a link can be sent, a reload keeps it.

import { FACT_KIND_LABELS, type FactKindLike } from "@/lib/client-facts";
import { CONFIDENCE_LEVELS, TARGET_LABELS, bulkApproveBlocker, type ConfidenceLike, type ProposalActionLike, type ProposalFlag, type ProposalTargetLike } from "@/lib/knowledge-proposals";
import { ACTION_GROUPS, actionGroup, type ActionGroup } from "@/lib/proposal-quality";

export type ReviewFilters = {
  clientId: string | null;
  /// OR between kinds. Empty means every kind.
  kinds: string[];
  attention: boolean;
  source: string | null;
  by: string | null;
  /// Waiting longer than this many days.
  age: number | null;
  /// New or a change (CHANGE: SUPERSEDE or CONTRADICT), grouped as on
  /// "איכות החילוץ" (lib/proposal-quality.ts, actionGroup). 12.12.2026.
  action: ActionGroup | null;
  /// The review level the proposal arrived with, the one "איכות החילוץ"
  /// counts it under (resolveLevel), not the card's level today.
  level: ConfidenceLike | null;
  /// "של כולם" on "אישורים" (`scope=all`): not a filter, kept so a link
  /// and a chip do not fall back to "mine".
  everyone: boolean;
};

/// Nothing chosen. "ניקוי הסינון" goes here, keeping `everyone`.
export const NO_REVIEW_FILTERS: ReviewFilters = { clientId: null, kinds: [], attention: false, source: null, by: null, age: null, action: null, level: null, everyone: false };

export const AGE_OPTIONS = [3, 7] as const;

type Params = Record<string, string | string[] | undefined>;

function one(v: string | string[] | undefined): string | null {
  const s = Array.isArray(v) ? v[0] : v;
  return s && s.trim() ? s.trim() : null;
}

function many(v: string | string[] | undefined): string[] {
  const all = Array.isArray(v) ? v : v ? [v] : [];
  return [...new Set(all.map((s) => s.trim()).filter(Boolean))];
}

export function parseReviewFilters(params: Params): ReviewFilters {
  const age = Number(one(params.age));
  const action = one(params.action);
  const level = one(params.level);
  return {
    clientId: one(params.clientId),
    kinds: many(params.kind),
    attention: one(params.attention) === "1",
    source: one(params.source),
    by: one(params.by),
    age: (AGE_OPTIONS as readonly number[]).includes(age) ? age : null,
    action: (ACTION_GROUPS as readonly string[]).includes(action ?? "") ? (action as ActionGroup) : null,
    level: (CONFIDENCE_LEVELS as readonly string[]).includes(level ?? "") ? (level as ConfidenceLike) : null,
    everyone: one(params.scope) === "all",
  };
}

/// Any filter other than the client. The client alone keeps the screen as
/// it was before filters: decided rows still show in their batch.
export function narrowsItems(f: ReviewFilters): boolean {
  return f.kinds.length > 0 || f.attention || !!f.source || !!f.by || f.age !== null || !!f.action || !!f.level;
}

/// The tab "ידע מהחילוץ" of "אישורים" (20.10.2026), with the filters.
export function reviewFiltersHref(f: ReviewFilters): string {
  const q = new URLSearchParams({ tab: "knowledge" });
  if (f.clientId) q.set("clientId", f.clientId);
  for (const k of f.kinds) q.append("kind", k);
  if (f.attention) q.set("attention", "1");
  if (f.source) q.set("source", f.source);
  if (f.by) q.set("by", f.by);
  if (f.age !== null) q.set("age", String(f.age));
  if (f.action) q.set("action", f.action);
  if (f.level) q.set("level", f.level);
  if (f.everyone) q.set("scope", "all");
  return `/app/approvals?${q.toString()}`;
}

type KindLike = { target: ProposalTargetLike; payload: Record<string, unknown> };

/// A fact by its kind (כספים, מיקום...), everything else by what it is.
export function proposalKindKey(p: KindLike): string {
  if (p.target === "FACT" && typeof p.payload.kind === "string" && p.payload.kind in FACT_KIND_LABELS) return `FACT.${p.payload.kind}`;
  return p.target;
}

export function proposalKindLabel(key: string): string {
  const { kind, supersede } = splitPauseKey(key);
  const label = kind.startsWith("FACT.") ? (FACT_KIND_LABELS[kind.slice(5) as FactKindLike] ?? TARGET_LABELS.FACT) : (TARGET_LABELS[kind as ProposalTargetLike] ?? kind);
  return supersede ? `עדכון של ${label}` : label;
}

/// The end of a pause key for updates of a kind (autoPauseKey).
export const SUPERSEDE_PAUSE_SUFFIX = ":SUPERSEDE";

/// The bucket an auto-applied proposal counts in for a kind's pause
/// (lib/auto-apply.ts, kindPauseDue): its kind (proposalKindKey), and for
/// an update (SUPERSEDE, 28.11.2026) the kind with ":SUPERSEDE", so a bad
/// stretch of updates sends back only updates, and the history of new
/// items of the same kind does not hold them back.
export function autoPauseKey(p: KindLike & { action: string }): string {
  const key = proposalKindKey(p);
  return p.action === "SUPERSEDE" ? `${key}${SUPERSEDE_PAUSE_SUFFIX}` : key;
}

/// A pause key read back: the kind (proposalKindKey) and whether it is the
/// bucket of its updates.
export function splitPauseKey(key: string): { kind: string; supersede: boolean } {
  return key.endsWith(SUPERSEDE_PAUSE_SUFFIX) ? { kind: key.slice(0, -SUPERSEDE_PAUSE_SUFFIX.length), supersede: true } : { kind: key, supersede: false };
}

type AttentionLike = KindLike & { action: ProposalActionLike; flags: ProposalFlag[]; hiddenFor: string | null; confidence: { level: ConfidenceLike } };

/// What a person should look at closely: what is approved one at a time
/// (a change, a possible duplicate, a low review level), anything a rule
/// flagged, anything sensitive (approved together since 19.11.2026, still
/// worth a close read), and a sensitive item waiting for someone else.
export function needsAttention(p: AttentionLike): boolean {
  return !!p.hiddenFor || p.flags.length > 0 || p.payload.sensitivity === "SENSITIVE" || !!bulkApproveBlocker({ ...p, level: p.confidence.level });
}

export type FilterableBatch = { clientId: string; sourceKind: string | null; createdById: string | null; createdAt: Date };
/// `cellLevel`: the level "איכות החילוץ" counts it under (resolveLevel).
type FilterableProposal = AttentionLike & { state: string; cellLevel: ConfidenceLike };

const DAY = 24 * 60 * 60 * 1000;

export function batchMatches(b: FilterableBatch, f: ReviewFilters, now: Date): boolean {
  if (f.clientId && b.clientId !== f.clientId) return false;
  if (f.source && b.sourceKind !== f.source) return false;
  if (f.by && b.createdById !== f.by) return false;
  if (f.age !== null && now.getTime() - b.createdAt.getTime() < f.age * DAY) return false;
  return true;
}

export function proposalMatches(p: FilterableProposal, f: ReviewFilters): boolean {
  if (p.state !== "PENDING") return !narrowsItems(f);
  if (f.kinds.length > 0 && !f.kinds.includes(proposalKindKey(p))) return false;
  if (f.attention && !needsAttention(p)) return false;
  if (f.action && actionGroup(p.action) !== f.action) return false;
  if (f.level && p.cellLevel !== f.level) return false;
  return true;
}

/// Batches with something that needs a person, or a temporary fact that
/// loses its value while it waits, come first. Then newest first. The
/// rows inside a batch keep the order of the meeting.
export function batchUrgent(proposals: FilterableProposal[]): boolean {
  return proposals.some((p) => p.state === "PENDING" && (needsAttention(p) || proposalKindKey(p) === "FACT.TEMPORARY"));
}

export type FacetCounts = {
  clients: Map<string, number>;
  kinds: Map<string, number>;
  sources: Map<string, number>;
  people: Map<string, number>;
  attention: number;
};

/// How many pending proposals each option would show, given every other
/// filter that is set. Choosing a client updates the kind counts, choosing
/// a kind updates the client counts, and so on. A facet never narrows its
/// own counts: with "כספים" chosen, "איש קשר" still says how many it would
/// add.
export function facetCounts(items: { batch: FilterableBatch; proposals: FilterableProposal[] }[], f: ReviewFilters, now: Date): FacetCounts {
  const out: FacetCounts = { clients: new Map(), kinds: new Map(), sources: new Map(), people: new Map(), attention: 0 };
  const bump = (m: Map<string, number>, k: string | null) => {
    if (k) m.set(k, (m.get(k) ?? 0) + 1);
  };
  const without = {
    client: { ...f, clientId: null },
    kind: { ...f, kinds: [] },
    attention: { ...f, attention: false },
    source: { ...f, source: null },
    by: { ...f, by: null },
  };
  for (const { batch, proposals } of items) {
    for (const p of proposals) {
      if (p.state !== "PENDING") continue;
      const ok = (g: ReviewFilters) => batchMatches(batch, g, now) && proposalMatches(p, g);
      if (ok(without.client)) bump(out.clients, batch.clientId);
      if (ok(without.kind)) bump(out.kinds, proposalKindKey(p));
      if (ok(without.source)) bump(out.sources, batch.sourceKind);
      if (ok(without.by)) bump(out.people, batch.createdById);
      if (ok(without.attention) && needsAttention(p)) out.attention += 1;
    }
  }
  return out;
}

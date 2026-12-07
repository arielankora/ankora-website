import { namesMatch, normalizeName } from "@/lib/name-match";

// The parent a proposed entity names, found in the file (6.12.2026).
//
// A proposal says "a subsidiary of RIMED"; the file has "Rimed Ltd", or
// has the Israeli company only as the client itself. Matching the exact
// word failed the approval, and the person approving had to add the
// parent by hand or drop the link. Now the parent is found by the same
// narrow name rule as duplicates (lib/name-match.ts), and only when one
// entity fits: two that fit are a question, not an answer.
//
// What is never done: creating the parent. An entity nobody approved, with
// no country and no source, is worse than a missing link.

export type ParentCandidate = { id: string; name: string; legalName: string | null; parentId: string | null };

function only<T>(list: T[]): T | null {
  return list.length === 1 ? list[0] : null;
}

/// The entity `parentName` means, or null when none or more than one fits.
export function pickParentEntity(parentName: string, candidates: ParentCandidate[], client?: { name: string; legalName?: string | null }): ParentCandidate | null {
  const wanted = normalizeName(parentName);
  if (!wanted) return null;
  const names = (c: ParentCandidate) => [c.name, c.legalName].filter((n): n is string => !!n?.trim());

  // 1. The same name, written the same way (or its legal name).
  const exact = candidates.filter((c) => names(c).some((n) => normalizeName(n) === wanted));
  if (exact.length) return only(exact);

  // 2. The same name written differently, or one part of the other
  //    ("RIMED" and "Rimed Ltd").
  const close = candidates.filter((c) => names(c).some((n) => namesMatch(parentName, n) !== null));
  if (close.length) return only(close);

  // 3. The client's own name: the one entity at the top of the tree.
  const clientNames = [client?.name, client?.legalName].filter((n): n is string => !!n?.trim());
  if (clientNames.some((n) => namesMatch(parentName, n) !== null)) return only(candidates.filter((c) => !c.parentId));
  return null;
}

/// The line kept on an entity whose parent was not found, so the link is
/// closed later rather than lost.
export function parentNotFoundNote(parentName: string): string {
  return `ישות האם "${parentName.trim()}" לא נמצאה בתיק. מוסיפים אותה ומקשרים.`;
}

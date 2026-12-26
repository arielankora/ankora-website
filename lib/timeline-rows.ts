// The rows of the labels on a client's 90-day line (26.12.2026): two dates
// a few days apart used to draw one label over the other, which hid part of
// a date ("28.12" read as "8.12"). A label that would touch the one before
// it goes one row down.
//
// Pure, and by an estimate of each label's width, so the server and the
// browser draw the same thing and nothing moves after the page loads.

/// The narrowest the line gets, in pixels: the lanes' min-w-[760px] less the
/// 110px of the lane's name. On a wider screen labels only move apart.
const TRACK_PX = 650;
/// The label's own limit, max-w-[11rem].
export const LABEL_MAX_PX = 176;
/// A generous average for 11px text, in Hebrew and in English.
const CHAR_PX = 6.5;
/// px-2 on both sides, and the space between the title and the date.
const PADDING_PX = 20;
const GAP_PX = 6;

export function labelWidthPx(text: string): number {
  return Math.min(LABEL_MAX_PX, text.length * CHAR_PX + PADDING_PX);
}

/// The row of each label, by id, from 0 at the top, and how many rows there
/// are (at least 1). `offset` is the label's place on the line, 0 to 1.
export function timelineRows(labels: { id: string; offset: number; text: string }[]): { rowOf: Map<string, number>; rows: number } {
  const rowOf = new Map<string, number>();
  const ends: number[] = [];
  for (const l of [...labels].sort((a, b) => a.offset - b.offset)) {
    const start = l.offset * TRACK_PX;
    let row = ends.findIndex((end) => end + GAP_PX <= start);
    if (row === -1) row = ends.length;
    ends[row] = start + labelWidthPx(l.text);
    rowOf.set(l.id, row);
  }
  return { rowOf, rows: Math.max(1, ends.length) };
}

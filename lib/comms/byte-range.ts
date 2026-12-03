// 3.12.2026: a call recording answered as one whole file, with no
// Accept-Ranges and no 206 answer to a Range request, cannot be seeked in
// Chrome: dragging the <audio> bar snaps it back, and the listener must hear
// the call again from the start (Anna's report). This reads the Range header
// of the request and says which bytes to send. Only one range is served
// (bytes=a-b, bytes=a-, bytes=-n), which is all an <audio> element asks.

export type ByteRange =
  | { kind: "full" }
  | { kind: "partial"; start: number; end: number }
  | { kind: "unsatisfiable" };

export function parseByteRange(header: string | null, size: number): ByteRange {
  if (!header) return { kind: "full" };
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  // A form we do not read (several ranges, another unit) gets the whole file,
  // as the HTTP rules allow.
  if (!match) return { kind: "full" };
  const [, startText, endText] = match;
  if (startText === "" && endText === "") return { kind: "full" };
  if (size === 0) return { kind: "unsatisfiable" };

  if (startText === "") {
    const suffix = Number(endText);
    if (suffix === 0) return { kind: "unsatisfiable" };
    return { kind: "partial", start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(startText);
  if (start >= size) return { kind: "unsatisfiable" };
  const end = endText === "" ? size - 1 : Math.min(Number(endText), size - 1);
  if (end < start) return { kind: "full" };
  return { kind: "partial", start, end };
}

// The Response for an audio file, whole or one range of it.
export function audioResponse(
  request: Request,
  audio: { bytes: ArrayBuffer; contentType: string },
): Response {
  const size = audio.bytes.byteLength;
  const base = {
    "content-type": audio.contentType,
    "accept-ranges": "bytes",
    "cache-control": "private, no-store",
  };
  const range = parseByteRange(request.headers.get("range"), size);
  if (range.kind === "unsatisfiable") {
    return new Response(null, { status: 416, headers: { ...base, "content-range": `bytes */${size}` } });
  }
  if (range.kind === "partial") {
    const body = audio.bytes.slice(range.start, range.end + 1);
    return new Response(body, {
      status: 206,
      headers: {
        ...base,
        "content-length": String(body.byteLength),
        "content-range": `bytes ${range.start}-${range.end}/${size}`,
      },
    });
  }
  return new Response(audio.bytes, { headers: { ...base, "content-length": String(size) } });
}

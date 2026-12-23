/** Anonymous per-request correlation only. Never include queries, cookies or raw errors. */
export const EXPLORE_REQUEST_ID_HEADER = "x-reylumi-explore-request-id";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const NAMES = new Set(["Error", "TypeError", "ReferenceError", "RangeError", "SyntaxError", "AbortError", "TimeoutError", "ReadConnectionError", "ChunkLoadError"]);

export function exploreRequestId(value: unknown): string | null {
  return typeof value === "string" && UUID.test(value) ? value.toLowerCase() : null;
}

function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" ? value as Record<string, unknown> : {};
}

export function exploreErrorDigest(error: unknown): string | null {
  const value = object(error).digest;
  if (typeof value !== "string") return null;
  if (/^\d{1,20}$/.test(value)) return value;
  const requestId = value.startsWith("explore:") ? exploreRequestId(value.slice(8)) : null;
  return requestId ? `explore:${requestId}` : null;
}

export function exploreDigestRequestId(digest: string | null): string | null {
  return digest?.startsWith("explore:") ? exploreRequestId(digest.slice(8)) : null;
}

export type ExploreErrorKind = "timeout" | "network" | "chunk-load" | "property-access" | "missing-function" | "render";
const KINDS = new Set<ExploreErrorKind>(["timeout", "network", "chunk-load", "property-access", "missing-function", "render"]);

export function summarizeExploreError(error: unknown) {
  const detail = object(error);
  const message = typeof detail.message === "string" ? detail.message : "";
  const name = typeof detail.name === "string" && NAMES.has(detail.name) ? detail.name : "Error";
  const code = typeof detail.code === "string" && /^(?:[0-9]{5}|PGRST[0-9]{3})$/.test(detail.code) ? detail.code : null;
  const kind: ExploreErrorKind = detail.kind === "timeout" || code === "57014" || name === "TimeoutError" || /timed?\s?out|took too long/i.test(message) ? "timeout"
    : name === "ChunkLoadError" || /loading chunk|chunkloaderror/i.test(message) ? "chunk-load"
    : /load failed|failed to fetch|network|connection/i.test(message) ? "network"
    : /cannot read|(?:undefined|null) is not an object/i.test(message) ? "property-access"
    : /not a function/i.test(message) ? "missing-function" : "render";
  // A bundle location identifies the failing code without recording origins,
  // source text, arbitrary paths, user identifiers or error message contents.
  const stack = typeof detail.stack === "string" ? detail.stack : "";
  const frame = stack.match(/(?:_next\/static\/chunks|\.next\/server\/chunks)\/[a-zA-Z0-9_-]{1,100}\.js:\d{1,8}:\d{1,8}/)?.[0] ?? null;
  return { name, kind, code, frame };
}

export function parseExploreBrowserReport(value: unknown) {
  const data = object(value);
  const reportId = exploreRequestId(data.reportId);
  if (!reportId || typeof data.name !== "string" || !NAMES.has(data.name) || !KINDS.has(data.kind as ExploreErrorKind)) return null;
  const digest = exploreErrorDigest({ digest: data.digest });
  const frame = typeof data.frame === "string" && /^(?:_next\/static\/chunks|\.next\/server\/chunks)\/[a-zA-Z0-9_-]{1,100}\.js:\d{1,8}:\d{1,8}$/.test(data.frame) ? data.frame : null;
  return { reportId, requestId: exploreDigestRequestId(digest), digest, name: data.name, kind: data.kind as ExploreErrorKind, frame };
}

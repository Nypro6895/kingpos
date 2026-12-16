import { createHash } from "node:crypto";

/** Call only after the scoped action has checked the current session/capability.
 * No shared HTTP cache is permitted, including on a 304 authorization check.
 */
export function portableWorkspaceResponse(request: Request, value: unknown, conditional = false) {
  const body = JSON.stringify(value);
  const headers: Record<string, string> = {
    "Cache-Control": "private, no-store",
    Vary: "Cookie",
    "Content-Type": "application/json",
  };
  if (conditional) {
    const etag = '"' + createHash("sha256").update(body).digest("hex") + '"';
    headers.ETag = etag;
    if (request.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers });
  }
  return new Response(body, { headers });
}

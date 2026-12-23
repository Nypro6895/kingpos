import { NextResponse, type NextRequest } from "next/server";
import { EXPLORE_REQUEST_ID_HEADER } from "@/lib/explore-error-diagnostics";
export function proxy(request: NextRequest) {
  const headers = new Headers(request.headers);
  headers.set(EXPLORE_REQUEST_ID_HEADER, crypto.randomUUID());
  const cookie = request.nextUrl.pathname.startsWith("/before/") ? "qa-before-seen" : "qa-after-seen";
  headers.set("x-explore-qa-fail-once", request.cookies.has(cookie) ? "0" : "1");
  const response = NextResponse.next({ request: { headers } });
  // Cross-instance deterministic fixture; only a synthetic browser-session flag.
  // A Link prefetch must not consume the failure before the test is opened.
  if (request.nextUrl.pathname.endsWith("/explore") && !request.headers.has("next-router-prefetch")) response.cookies.set(cookie, "1", { httpOnly: true, sameSite: "lax", path: "/" });
  return response;
}

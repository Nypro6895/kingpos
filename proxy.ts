import { NextResponse, type NextRequest } from "next/server";
import { privateCapabilityResponseHeaders } from "@/lib/browser-security-headers";
import { isReylumiIOSClient, isIOSExcludedPath } from "@/lib/ios-client";
import { ownerPosBrowserDestination } from "@/lib/owner-pos-entry";
import { ABUSE_DEVICE_COOKIE, ABUSE_HEADER, ABUSE_SIGNATURE_HEADER, abuseSigningKey, newDeviceToken, readDeviceToken, signSafetyContext } from "@/lib/abuse-signals";
import { refreshRequestSession } from "@/lib/supabase/refresh-session";
import { ADMIN_SESSION_COOKIE, readAdminSession, touchAdminSession, sessionCookieOptions } from "@/lib/supabase/session-policy";
import { APP_LOCAL_TRACE_REQUEST_ID, APP_LOCAL_TRACE_PROXY_REFRESH, APP_LOCAL_TRACE_PROXY_FAILURE, appLocalTraceRequestId, stripAppLocalCommandTraceHeaders, appLocalTraceNow, appLocalTraceDuration } from "@/lib/app-local-command-trace-protocol";
import { EXPLORE_REQUEST_ID_HEADER } from "@/lib/explore-error-diagnostics";

export async function proxy(request: NextRequest) {
  // Apple's association crawler has no user session. Serve this public OS
  // document without refreshing auth, issuing device cookies or role checks.
  if (request.nextUrl.pathname === "/.well-known/apple-app-site-association" || request.nextUrl.pathname === "/robots.txt" || request.nextUrl.pathname === "/sitemap.xml" || request.nextUrl.pathname.startsWith("/sitemaps/")) return NextResponse.next();
  if (isReylumiIOSClient(request.headers.get("user-agent")) && isIOSExcludedPath(request.nextUrl.pathname)) {
    return new NextResponse("This feature is not available in Reylumi for iOS.", { status: 403 });
  }
  const posDestination = ownerPosBrowserDestination(request.nextUrl.pathname, request.method, request.headers.get("user-agent"));
  if (posDestination) {
    const destination = request.nextUrl.clone();
    destination.pathname = posDestination;
    const response = NextResponse.redirect(destination);
    // Browser/app presentation differs at the same URL. Never share or persist
    // this redirect, and let Portable validate its existing device session.
    response.headers.set("Cache-Control", "private, no-store");
    response.headers.set("Vary", "User-Agent");
    return response;
  }
  const headers = new Headers(request.headers);
  // Never trust a browser-supplied correlation ID or persist one across requests.
  headers.delete(EXPLORE_REQUEST_ID_HEADER);
  const exploreRequestId = request.nextUrl.pathname === "/explore" || request.nextUrl.pathname.startsWith("/explore/") ? crypto.randomUUID() : null;
  if (exploreRequestId) headers.set(EXPLORE_REQUEST_ID_HEADER, exploreRequestId);
  // The route is set here, never trusted from an incoming browser header.
  headers.set("x-reylumi-pos-path", request.nextUrl.pathname);
  stripAppLocalCommandTraceHeaders(headers);
  const traceCommand = request.method === "POST" && request.nextUrl.pathname === "/api/app-local/command";
  let traceRequestId: string | undefined;
  if (traceCommand) {
    try { traceRequestId = appLocalTraceRequestId(headers.get(APP_LOCAL_TRACE_REQUEST_ID)) ?? crypto.randomUUID(); headers.set(APP_LOCAL_TRACE_REQUEST_ID, traceRequestId); } catch { /* Correlation cannot block a request. */ }
  }
  headers.delete("x-reylumi-auth-unavailable");
  const refreshStarted = traceCommand ? appLocalTraceNow() : 0;
  const refreshed = await refreshRequestSession(request);
  if (traceCommand) {
    try {
      headers.set(APP_LOCAL_TRACE_PROXY_REFRESH, appLocalTraceDuration(appLocalTraceNow() - refreshStarted).toFixed(1));
      if (refreshed.unavailable) headers.set(APP_LOCAL_TRACE_PROXY_FAILURE, "proxy_refresh_unavailable");
    } catch { /* Preserve the refresh result if diagnostics fail. */ }
  }
  const withTrace = <T extends NextResponse>(response: T): T => {
    if (exploreRequestId) response.headers.set(EXPLORE_REQUEST_ID_HEADER, exploreRequestId);
    for (const header of privateCapabilityResponseHeaders(request.nextUrl.pathname)) response.headers.set(header.key, header.value);
    try { if (traceRequestId) response.headers.set(APP_LOCAL_TRACE_REQUEST_ID, traceRequestId); } catch { /* Headers are diagnostic only. */ }
    return response;
  };
  if (refreshed.unavailable) headers.set("x-reylumi-auth-unavailable", "1");
  const access = request.cookies.get("sb-access-token")?.value;
  const adminCookie = request.cookies.get(ADMIN_SESSION_COOKIE)?.value;
  const adminPath = request.nextUrl.pathname === "/admin" || request.nextUrl.pathname.startsWith("/admin/");
  const adminApi = request.nextUrl.pathname.startsWith("/api/admin/");
  let touchedAdmin: string | null = null;
  if ((adminPath || adminApi) && access && !refreshed.unavailable) {
    if (!readAdminSession(adminCookie, access)) {
      if (adminApi) return NextResponse.json({ error: "Admin session expired. Log in again." }, { status: 401, headers: { "Cache-Control": "no-store" } });
      const login = new URL("/login", request.url);
      login.searchParams.set("next", request.nextUrl.pathname + request.nextUrl.search);
      login.searchParams.set("message", "Admin session expired. Log in again.");
      const response = NextResponse.redirect(login);
      for (const update of refreshed.updates) response.cookies.set(update.name, update.value, update.options);
      return response;
    }
    // Background polling and RSC prefetch must not keep an idle admin signed in.
    if (request.headers.get("sec-fetch-dest") === "document" && !request.headers.has("next-router-prefetch") && request.headers.get("purpose") !== "prefetch") {
      touchedAdmin = touchAdminSession(adminCookie!, access);
      if (touchedAdmin) request.cookies.set(ADMIN_SESSION_COOKIE, touchedAdmin);
    }
  }
  headers.set("cookie", request.cookies.toString());
  headers.delete(ABUSE_HEADER); headers.delete(ABUSE_SIGNATURE_HEADER);
  if (!abuseSigningKey()) {
    const response = NextResponse.next({ request: { headers } });
    for (const update of refreshed.updates) response.cookies.set(update.name, update.value, update.options);
    return withTrace(response);
  }
  const existing = request.cookies.get(ABUSE_DEVICE_COOKIE)?.value;
  const token = readDeviceToken(existing) ? existing! : newDeviceToken();
  const context = signSafetyContext(token, request.headers);
  headers.set(ABUSE_HEADER, context.payload); headers.set(ABUSE_SIGNATURE_HEADER, context.signature);
  // Make the newly issued cookie available to actions in the same first request.
  if (token !== existing) {
    const jar = request.cookies; jar.set(ABUSE_DEVICE_COOKIE, token);
    headers.set("cookie", jar.toString());
  }
  const response = NextResponse.next({ request: { headers } });
  for (const update of refreshed.updates) response.cookies.set(update.name, update.value, update.options);
  if (refreshed.updates.length || touchedAdmin) response.headers.set("Cache-Control", "private, no-store");
  if (touchedAdmin) response.cookies.set(ADMIN_SESSION_COOKIE, touchedAdmin, sessionCookieOptions(false));
  if (token !== existing) response.cookies.set(ABUSE_DEVICE_COOKIE, token, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 90 });
  return withTrace(response);
}
export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|jpeg|webp|svg|gif|ico|css|js|woff2?|mp4|exe)$).*)"] };

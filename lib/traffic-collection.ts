import "server-only";
import { createHmac } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import type { NextRequest } from "next/server";
import { parseLoginUserAgent } from "@/lib/account-security-shared";
import { isReylumiIOSClient } from "@/lib/ios-client";
import { readBoundedRequestText, RequestBodyError } from "@/lib/request-body";
import { isSameOriginMutation } from "@/lib/request-origin";
import {
  ACCESS_TOKEN_COOKIE, REFRESH_TOKEN_COOKIE, PENDING_MFA_ACCESS_TOKEN_COOKIE,
  PENDING_MFA_REFRESH_TOKEN_COOKIE, getSupabaseAuthUser,
} from "@/lib/supabase/server";

const sessionPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const botPattern = /bot\b|crawler|spider|slurp|headlesschrome|facebookexternalhit|preview\b|lighthouse|^curl\/|^wget\//i;
const empty = (status = 204) => new Response(null, { status, headers: { "Cache-Control": "private, no-store" } });

// Per-worker overload guard before auth or database work. The per-session
// allowance leaves room for sign-in changes. Bound rotating IDs as well.
const attempts = new Map<string, number>();
let windowEnd = 0;
let total = 0;
function admit(session: string) {
  const now = Date.now();
  if (now >= windowEnd) {
    attempts.clear();
    windowEnd = now + 60_000;
    total = 0;
  }
  const count = attempts.get(session) ?? 0;
  if (count >= 4 || total >= 6_000) return false;
  attempts.set(session, count + 1);
  total++;
  return true;
}

// Channel is a presentation hint only. App user agents may contain a complete
// Safari or Chrome token, including iOS variants of other browsers.
function channel(agent: string, display: string) {
  if (isReylumiIOSClient(agent)) return "ios";
  if (/(?:^|\s)ReylumiAndroid\/\d+(?:\.\d+)*(?:\s|$)/.test(agent)) return "android";
  if (display === "windows") return "windows";
  if (display === "pwa") return "pwa";
  if (/\bEdg(?:iOS|A)\//i.test(agent)) return "edge";
  if (/\bFxiOS\//i.test(agent)) return "firefox";
  if (/\bOPiOS\//i.test(agent)) return "opera";
  switch (parseLoginUserAgent(agent).browserName) {
    case "Chrome": return "chrome";
    case "Safari": return "safari";
    case "Firefox": return "firefox";
    case "Edge": return "edge";
    case "Samsung Internet": return "samsung";
    case "Opera": return "opera";
    default: return "other";
  }
}

// Only trust geography supplied by the hosting edge. Never consult forwarding
// addresses, device location, request bodies or the login/security logs.
function area(headers: Headers) {
  const missing = { p_country: null, p_region: null, p_city: null };
  if (process.env.VERCEL !== "1") return missing;
  const country = headers.get("x-vercel-ip-country")?.toUpperCase();
  if (!country || !/^[A-Z]{2}$/.test(country) || country === "XX") return missing;
  const region = headers.get("x-vercel-ip-country-region")?.toUpperCase();
  let city: string | null = null;
  const encoded = headers.get("x-vercel-ip-city");
  if (encoded && encoded.length <= 720) {
    try {
      const value = decodeURIComponent(encoded.replace(/\+/g, " ")).normalize("NFC").trim();
      if (value.length <= 80 && /\p{L}/u.test(value) && /^[\p{L}\p{M} .’'()-]+$/u.test(value) && !/^unknown$/i.test(value)) city = value;
    } catch { /* Malformed geography never rejects a valid visit. */ }
  }
  return { p_country: country, p_region: region && /^[A-Z0-9]{1,3}$/.test(region) ? region : null, p_city: city };
}

export async function collectTraffic(request: NextRequest) {
  if (!isSameOriginMutation(request)) return empty(403);
  const headers = request.headers;
  const agent = headers.get("user-agent");
  if (process.env.REYLUMI_TRAFFIC_ENABLED !== "1" || headers.get("dnt") === "1" || headers.get("sec-gpc") === "1" ||
    !agent || agent.length > 1024 || botPattern.test(agent) || headers.has("next-router-prefetch") ||
    /prefetch|prerender/i.test(headers.get("sec-purpose") ?? "") || headers.get("purpose") === "prefetch") return empty();
  if (headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() !== "application/json") return empty(415);

  let input: unknown;
  try { input = JSON.parse(await readBoundedRequestText(request, 256, 2_000)); }
  catch (error) { return empty(error instanceof RequestBodyError ? error.status : 400); }
  if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).length !== 2 ||
    !("session" in input) || typeof input.session !== "string" || !sessionPattern.test(input.session) ||
    !("display" in input) || typeof input.display !== "string" || !["browser", "pwa", "windows"].includes(input.display)) return empty(400);

  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!url || !key) return empty(503);
  const hash = (kind: "session" | "member", id: string) =>
    createHmac("sha256", key).update("reylumi:traffic:v1:" + kind + ":" + id).digest("hex");
  const session = hash("session", input.session.toLowerCase());
  if (!admit(session)) return empty();

  try {
    // Missing, expired, revoked and pending-MFA identities are distinct from
    // confirmed guests. Never silently turn an identity failure into a visit.
    const jar = request.cookies;
    if (jar.has(PENDING_MFA_ACCESS_TOKEN_COOKIE) || jar.has(PENDING_MFA_REFRESH_TOKEN_COOKIE)) return empty();
    let member: string | null = null;
    let authUserId: string | null = null;
    if (headers.has("authorization") || jar.has(ACCESS_TOKEN_COOKIE) || jar.has(REFRESH_TOKEN_COOKIE)) {
      const user = await getSupabaseAuthUser({ throwOnUnavailable: true });
      if (!user?.id) return empty();
      if (!user.is_anonymous) {
        authUserId = user.id;
        member = hash("member", user.id);
      }
    }
    const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
    // Only the server may bind an active account. The short-lived link is
    // separate from the anonymous session history and never comes from input.
    const { error } = await client.rpc("record_platform_traffic_online", {
      p_session: session, p_member: member, p_auth_user_id: authUserId,
      p_channel: channel(agent, input.display), ...area(headers),
    }).abortSignal(AbortSignal.timeout(3_000));
    return empty(error ? 503 : 204);
  } catch {
    // Authentication and database details, identifiers and network headers
    // must not be written to analytics or returned to a caller.
    return empty(503);
  }
}

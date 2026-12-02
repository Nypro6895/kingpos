import { isSameOriginMutation } from "@/lib/request-origin";
import { ACCOUNT_LOGIN_SESSION_COOKIE } from "@/lib/account-security-shared";
import { recordCurrentAccountSessionLogout } from "@/lib/account-security";
import { clearSupabaseSessionCookieWriter, createSupabaseServerClient, createUserScopedSupabaseServerClient, getAccessTokenFromRequest, getSupabaseSessionTokensFromRequest } from "@/lib/supabase/server";
import { clearWorkspaceContextCookies } from "@/lib/current-context";
import { NextResponse } from "next/server";
import { cookies, headers } from "next/headers";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function authSessionId(token: string | undefined): string | null {
  try {
    const id: unknown = JSON.parse(Buffer.from(token?.split(".")[1] ?? "", "base64url").toString()).session_id;
    return typeof id === "string" && uuid.test(id) ? id : null;
  } catch { return null; }
}

export async function POST(request: Request) {
  if (!isSameOriginMutation(request)) return Response.json({ error: "Invalid request origin. Reload the page and try again." }, { status: 403, headers: { "Cache-Control": "no-store" } });
  const cookieStore = await cookies();
  const installation = (await headers()).get("x-reylumi-notification-installation");
  let notificationSafe = !installation || !uuid.test(installation);
  if (installation && uuid.test(installation)) {
    try {
      // This one ownership-scoped cleanup RPC verifies its JWT and active
      // session in PostgREST. Unrelated profile/business reads cannot block it.
      const access = await getAccessTokenFromRequest();
      const client = access ? createUserScopedSupabaseServerClient(access) : null;
      if (client) {
        const { error } = await client.rpc("notification_remove_device", { p_installation: installation });
        if (error) throw error;
        notificationSafe = true;
      }
    } catch { /* Failed admission alone cannot prove an old push binding is inactive; MFA may now be required. */ }
  }
  await recordCurrentAccountSessionLogout().catch(() => undefined);
  // Revoke this Supabase session as well as clearing browser cookies.
  try {
    const tokens = await getSupabaseSessionTokensFromRequest();
    const client = createSupabaseServerClient();
    if (client && tokens) {
      const result = await client.auth.refreshSession({ refresh_token: tokens.refreshToken });
      // This comparison grants no authority: the refresh result was verified by
      // the provider. Never revoke another session from a stale/mixed cookie.
      const expectedSession = authSessionId(tokens.accessToken);
      if (result.data.session && expectedSession && authSessionId(result.data.session.access_token) === expectedSession) {
        const signedOut = await client.auth.signOut({ scope: "local" });
        // Provider revocation also invalidates the notification's bound Auth
        // session, so failed device cleanup need not trap a signed-out user.
        if (!signedOut.error) notificationSafe = true;
      }
    }
  } catch { /* Local logout still completes when the auth service is unavailable. */ }
  if (!notificationSafe) {
    return NextResponse.json({ error: "Could not finish signing out. Please try again." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
  const response = NextResponse.json({
    redirectTo: "/login?message=You have been logged out.",
  }, { headers: { "Cache-Control": "no-store" } });

  clearSupabaseSessionCookieWriter(
    response.cookies,
    cookieStore.getAll().map((cookie) => cookie.name),
  );
  response.cookies.delete(ACCOUNT_LOGIN_SESSION_COOKIE);
  clearWorkspaceContextCookies(response.cookies);

  return response;
}

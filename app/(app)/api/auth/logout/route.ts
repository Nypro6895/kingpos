import { isSameOriginMutation } from "@/lib/request-origin";
import { ACCOUNT_LOGIN_SESSION_COOKIE } from "@/lib/account-security-shared";
import { recordCurrentAccountSessionLogout } from "@/lib/account-security";
import { clearSupabaseSessionCookieWriter, createAuthenticatedSupabaseServerClient, createSupabaseServerClient, REFRESH_TOKEN_COOKIE } from "@/lib/supabase/server";
import { clearWorkspaceContextCookies } from "@/lib/current-context";
import { NextResponse } from "next/server";
import { cookies, headers } from "next/headers";

export async function POST(request: Request) {
  if (!isSameOriginMutation(request)) return Response.json({ error: "Invalid request origin. Reload the page and try again." }, { status: 403, headers: { "Cache-Control": "no-store" } });
  const cookieStore = await cookies();
  const installation = (await headers()).get("x-reylumi-notification-installation");
  if (installation && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(installation)) {
    try {
      const client = await createAuthenticatedSupabaseServerClient({ throwOnUnavailable: true });
      if (client) {
        const { error } = await client.rpc("notification_remove_device", { p_installation: installation });
        if (error) throw error;
      }
    } catch {
      return NextResponse.json({ error: "Could not finish signing out. Please try again." }, { status: 503 });
    }
  }
  await recordCurrentAccountSessionLogout().catch(() => undefined);
  // Revoke this Supabase session as well as clearing browser cookies.
  try {
    const refresh = cookieStore.get(REFRESH_TOKEN_COOKIE)?.value;
    const client = createSupabaseServerClient();
    if (client && refresh) {
      const result = await client.auth.refreshSession({ refresh_token: refresh });
      if (result.data.session) await client.auth.signOut({ scope: "local" });
    }
  } catch { /* Local logout still completes when the auth service is unavailable. */ }
  const response = NextResponse.json({
    redirectTo: "/login?message=You have been logged out.",
  });

  clearSupabaseSessionCookieWriter(
    response.cookies,
    cookieStore.getAll().map((cookie) => cookie.name),
  );
  response.cookies.delete(ACCOUNT_LOGIN_SESSION_COOKIE);
  clearWorkspaceContextCookies(response.cookies);

  return response;
}

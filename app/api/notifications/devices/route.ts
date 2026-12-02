import { isSameOriginMutation } from "@/lib/request-origin";
import { readBoundedRequestText, RequestBodyError } from "@/lib/request-body";
import { createAuthenticatedSupabaseServerClient, getAccessTokenFromRequest } from "@/lib/supabase/server";
import { createClient } from "@supabase/supabase-js";
const headers = { "Cache-Control": "private, no-store" };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function GET() {
  try {
    const client = await createAuthenticatedSupabaseServerClient({ throwOnUnavailable: true });
    if (!client) return Response.json({ error: "Please sign in again." }, { status: 401, headers });
    const { data: actor, error } = await client.rpc("current_public_user_id");
    if (error || !actor) return Response.json({ error: "Please sign in again." }, { status: 401, headers });
    return Response.json({ recipientUserId: actor }, { headers });
  } catch { return Response.json({ error: "Notification settings are temporarily unavailable." }, { status: 503, headers }); }
}
async function mutate(request: Request, remove: boolean) {
  if (!isSameOriginMutation(request)) return Response.json({ error: "Invalid origin." }, { status: 403, headers });
  try {
    const text = await readBoundedRequestText(request, 4096);
    if (text.length > 4096) return Response.json({ error: "Invalid device." }, { status: 400, headers });
    let input;
    try { input = JSON.parse(text); }
    catch { return Response.json({ error: "Invalid device." }, { status: 400, headers }); }
    if (!input || typeof input !== "object" || !uuid.test(input.installationId ?? "") || Object.keys(input).some(key => !(remove ? ["installationId"] : ["installationId", "token", "environment", "authorization", "appVersion"]).includes(key)) || (!remove && (!/^[0-9a-f]{32,512}$/i.test(input.token ?? "") || !["development", "production"].includes(input.environment) || !["authorized", "provisional"].includes(input.authorization) || input.appVersion !== undefined && (typeof input.appVersion !== "string" || input.appVersion.length > 60)))) return Response.json({ error: "Invalid device." }, { status: 400, headers });
    const client = await createAuthenticatedSupabaseServerClient({ throwOnUnavailable: true });
    if (!client) return Response.json({ error: "Please sign in again." }, { status: 401, headers });
    const { data: actor, error: authError } = await client.rpc("current_public_user_id");
    if (authError || !actor) return Response.json({ error: "Please sign in again." }, { status: 401, headers });
    let error: unknown;
    if (remove) ({ error } = await client.rpc("notification_remove_device", { p_installation: input.installationId }));
    else {
      // The authenticated client above verified the request token/session. Never
      // accept a person/session ID from JavaScript or an arbitrary RPC caller.
      const access = await getAccessTokenFromRequest();
      const authSession = access ? JSON.parse(Buffer.from(access.split(".")[1] ?? "", "base64url").toString()).session_id : null;
      const { data: verifiedSession, error: sessionError } = await client.rpc("reylumi_account_session_state", {}, { get: true });
      const session = verifiedSession as { allowed?: unknown; registered?: unknown; session_id?: unknown } | null;
      const loginSession = session?.allowed === true && session.registered === true && typeof session.session_id === "string" ? session.session_id : null;
      if (sessionError) return Response.json({ error: "Could not verify this notification session." }, { status: 503, headers });
      if (typeof authSession !== "string" || !uuid.test(authSession) || typeof loginSession !== "string" || !uuid.test(loginSession)) return Response.json({ error: "Sign in again to enable device notifications." }, { status: 401, headers });
      const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
      if (!url || !key) throw Error("Device registration is not configured.");
      const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
      ({ error } = await admin.rpc("notification_register_device", { p_user: actor, p_login_session: loginSession, p_auth_session: authSession, p_installation: input.installationId, p_token: input.token.toLowerCase(), p_environment: input.environment, p_authorization: input.authorization, p_version: input.appVersion ?? "" }));
    }
    if (error) throw error;
    return Response.json({ ok: true, registered: !remove, recipientUserId: actor }, { headers });
  } catch (error) { return Response.json({ error: "Could not update notification device." }, { status: error instanceof RequestBodyError ? error.status : 503, headers }); }
}
export const POST = (request: Request) => mutate(request, false);
export const DELETE = (request: Request) => mutate(request, true);

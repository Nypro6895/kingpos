import { readBoundedRequestText, RequestBodyError } from "@/lib/request-body";
import { isSameOriginMutation } from "@/lib/request-origin";
import { getCurrentBusinessContext } from "@/lib/current-context";
import { getAppNotificationScopeForContext } from "@/lib/workspace-pending";
import { loadNotificationPage, loadNotificationDigest, readAccountNotificationPage } from "@/lib/notification-center";
import { createAuthenticatedSupabaseServerClient } from "@/lib/supabase/server";
import { headers as requestHeaders } from "next/headers";
const headers = { "Cache-Control": "private, no-store" };
const readAcknowledgedHeaders = { ...headers, "x-reylumi-experience-change": "notification-read" };
type InboxClient = NonNullable<Awaited<ReturnType<typeof createAuthenticatedSupabaseServerClient>>>;

// Bind the account-wide response to the same authenticated RPC client. This
// never trusts a viewer, membership or salon supplied by the browser.
async function inboxViewer(client: InboxClient) {
  const { data, error } = await client.rpc("current_public_user_id");
  if (error) throw error;
  if (data == null) return null;
  if (typeof data !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(data)) throw Error("Invalid inbox identity");
  return data;
}

async function receiptCount(client: InboxClient) {
  try {
    // Use the same visibility, channel preferences and suppression as the
    // rendered feed. No thumbnails, page enrichment or workspace resolution.
    const { data, error } = await client.rpc("notification_feed", { p_unread: true, p_limit: 1 });
    if (!error && Number.isSafeInteger(data?.unreadCount) && data.unreadCount >= 0) return data.unreadCount as number;
  } catch { /* The mark has committed. A missing count requests reconciliation. */ }
  return undefined;
}
export async function GET(request: Request) {
  if ((await requestHeaders()).get("x-reylumi-auth-unavailable") === "1") return Response.json({ error: "Authentication temporarily unavailable" }, { status: 503, headers });
  const url = new URL(request.url);
  const at = url.searchParams.get("before");
  const id = url.searchParams.get("id");
  if (
    (at || id) &&
    (!at ||
      !id ||
      !Number.isFinite(Date.parse(at)) ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        id,
      ))
  )
    return Response.json(
      { error: "Invalid cursor." },
      { status: 400, headers },
    );
  const limit = Number(url.searchParams.get("limit") ?? 10);
  if (!Number.isInteger(limit) || limit < 1 || limit > 50)
    return Response.json(
      { error: "Invalid page size." },
      { status: 400, headers },
    );
  try {
    if (request.headers.get("x-reylumi-inbox") === "actor-v1" && !url.searchParams.has("digest")) {
      const client = await createAuthenticatedSupabaseServerClient({ throwOnUnavailable: true });
      if (!client) return Response.json({ error: "Please sign in again." }, { status: 401, headers });
      const [viewer, page] = await Promise.all([
        inboxViewer(client),
        readAccountNotificationPage(client, { unread: url.searchParams.get("filter") === "unread", cursor: at && id ? { at, id } : undefined, limit }),
      ]);
      if (!viewer) return Response.json({ error: "Please sign in again." }, { status: 401, headers });
      return Response.json({ ...page, scopeKey: `${viewer}:inbox` }, { headers });
    }
    const context = await getCurrentBusinessContext();
    if (!context.user)
      return Response.json(
        { error: "Please sign in again." },
        { status: 401, headers },
      );
    const digest = url.searchParams.get("digest");
    if (digest && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(digest)) return Response.json({ error: "Invalid summary." }, { status: 400, headers });
    const scopeKey = `${context.user.id}:${context.currentWorkspace?.id ?? "personal"}`;
    if (digest) return Response.json({ ...await loadNotificationDigest(digest), scopeKey }, { headers });
    return Response.json(
      { ...await loadNotificationPage(context, {
        unread: url.searchParams.get("filter") === "unread",
        cursor: at && id ? { at, id } : undefined,
        limit,
      }), scopeKey },
      { headers },
    );
  } catch (error) {
    if (error instanceof RequestBodyError) return Response.json({ error: error.message }, { status: error.status, headers });
    return Response.json(
      { error: "Could not load notifications. Please try again." },
      { status: 503, headers },
    );
  }
}
export async function POST(request: Request) {
  if (!isSameOriginMutation(request))
    return Response.json(
      { error: "Invalid origin." },
      { status: 403, headers },
    );
  if ((await requestHeaders()).get("x-reylumi-auth-unavailable") === "1") return Response.json({ error: "Please reconnect and try again." }, { status: 503, headers });
  try {
    const raw = await readBoundedRequestText(request, 64000);
    let value: unknown;
    try { value = JSON.parse(raw); }
    catch { return Response.json({ error: "Invalid notifications." }, { status: 400, headers }); }
    if (!value || typeof value !== "object" || Array.isArray(value)) return Response.json({ error: "Invalid notifications." }, { status: 400, headers });
    const input = value as Record<string, unknown>;
    if (input.all === true) {
      const context = await getCurrentBusinessContext();
      if (!context.user)
        return Response.json(
          { error: "Please sign in again." },
          { status: 401, headers },
        );
      const client = await createAuthenticatedSupabaseServerClient();
      if (!client) throw Error("Unauthorized");
      const scope = getAppNotificationScopeForContext(context);
      const { error } = await client.rpc("mark_all_center_notifications", {
        p_kind: scope.recipientKind as string,
        p_salon: scope.salonId ?? null,
        p_account: scope.accountId ?? null,
      });
      if (error) throw error;
      return Response.json({ ok: true }, { headers: readAcknowledgedHeaders });
    }
    if (
      !Array.isArray(input.ids) ||
      input.ids.length > 50 ||
      input.ids.some(
        (id: unknown) =>
          typeof id !== "string" ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
            id,
          ),
      )
    )
      return Response.json(
        { error: "Invalid notifications." },
        { status: 400, headers },
      );
    const client = await createAuthenticatedSupabaseServerClient();
    if (!client)
      return Response.json(
        { error: "Please sign in again." },
        { status: 401, headers },
      );
    const accountReceipt = input.receipt === "actor-v1";
    const [{ data, error }, viewer] = await Promise.all([
      client.rpc("mark_visible_notifications", { p_ids: input.ids }),
      accountReceipt ? inboxViewer(client) : null,
    ]);
    if (error) throw error;
    if (accountReceipt) {
      if (!viewer) return Response.json({ error: "Please sign in again." }, { status: 401, headers });
      return Response.json({ ids: data ?? [], unreadCount: await receiptCount(client), scopeKey: `${viewer}:inbox` }, { headers: readAcknowledgedHeaders });
    }
    const context = await getCurrentBusinessContext();
    const page = context.user
      ? await loadNotificationPage(context, { limit: 1 }).catch(() => null)
      : null;
    return Response.json(
      {
        ids: data ?? [],
        unreadCount: page?.unreadCount,
        scopeKey: `${context.user?.id}:${context.currentWorkspace?.id ?? "personal"}`,
      },
      { headers: readAcknowledgedHeaders },
    );
  } catch (error) {
    if (error instanceof RequestBodyError) return Response.json({ error: error.message }, { status: error.status, headers });
    return Response.json(
      { error: "Could not save viewed notifications." },
      { status: 503, headers },
    );
  }
}

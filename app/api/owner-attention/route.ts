import { readBoundedRequestText, RequestBodyError } from "@/lib/request-body";
import { isSameOriginMutation } from "@/lib/request-origin";
import { NextRequest } from "next/server";
import { getCurrentBusinessContext, isOwnerMembership } from "@/lib/current-context";
import { createAuthenticatedSupabaseServerClient } from "@/lib/supabase/server";
import { readOwnerFinancialAttention } from "@/lib/owner-financial-attention";

const headers = { "Cache-Control": "private, no-store" };
const uuid = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const revision = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{32}$/.test(value);
const fail = (error: string, status: number) => Response.json({ error }, { status, headers });

export async function GET(request: NextRequest) {
  try {
    const context = await getCurrentBusinessContext();
    if (!context.user) return fail("Sign in required", 401);
    if (!context.currentSalon || !isOwnerMembership(context.currentMembership)) return fail("Owner access required", 403);
    const query = request.nextUrl.searchParams;
    if (query.get("salonId") !== context.currentSalon.id) return fail("Workspace changed. Reopen Today.", 409);
    if ([...query.keys()].some(key => !["salonId", "item", "page", "mode"].includes(key) || query.getAll(key).length !== 1)) return fail("Invalid query", 400);
    const item = query.get("item") ?? undefined, page = query.get("page") ?? "0", mode = query.get("mode") ?? "active";
    if ((item && item.length > 180) || !/^\d{1,6}$/.test(page) || Number(page) > 100000 || !["active", "history", "waiting"].includes(mode)) return fail("Invalid item or page", 400);
    if (mode === "waiting") {
      const db = await createAuthenticatedSupabaseServerClient();
      if (!db) return fail("Authentication unavailable", 503);
      const result = await db.rpc("owner_waiting_reminders", { p_salon: context.currentSalon.id });
      if (result.error) return fail("Waiting reminders could not load. Please retry.", 503);
      return Response.json(result.data, { headers });
    }
    return Response.json(await readOwnerFinancialAttention(context, item, Number(page), mode === "history"), { headers });
  } catch { return fail("Financial checks could not load. Please retry.", 503); }
}

export async function POST(request: NextRequest) {
  if (!isSameOriginMutation(request)) return fail("Invalid origin", 403);
  if (!request.headers.get("content-type")?.startsWith("application/json")) return fail("JSON required", 400);
  try {
    const raw = await readBoundedRequestText(request, 128000);
    if (raw.length > 128000) return fail("Request too large", 400);
    let body: Record<string, unknown>;
    try {
      const value: unknown = JSON.parse(raw);
      if (!value || typeof value !== "object" || Array.isArray(value)) return fail("Invalid request", 400);
      body = value as Record<string, unknown>;
    } catch { return fail("Invalid JSON", 400); }
    const context = await getCurrentBusinessContext();
    if (!context.user) return fail("Sign in required", 401);
    if (!context.currentSalon || !isOwnerMembership(context.currentMembership)) return fail("Owner access required", 403);
    if (body.salonId !== context.currentSalon.id) return fail("Workspace changed. Reopen Today.", 409);
    if (body.viewerId !== undefined && body.viewerId !== context.user.id) return fail("Account changed. Reopen this item.", 409);
    const db = await createAuthenticatedSupabaseServerClient();
    if (!db) return fail("Authentication unavailable", 503);
    let result;
    if (body.op === "selection" && uuid(body.requestId)) {
      result = await db.rpc("owner_attention_create_selection", { p_salon: context.currentSalon.id, p_request: body.requestId });
    } else if (body.op === "ignore-selection" && uuid(body.snapshotId) && uuid(body.requestId) && typeof body.all === "boolean") {
      const items = body.items ?? [];
      if (!Array.isArray(items) || items.length > 500 || (!body.all && !items.length) || items.some(item => !item || typeof item !== "object" || typeof item.key !== "string" || !item.key.length || item.key.length > 180 || !revision(item.revision))) return fail("Invalid selection", 400);
      result = await db.rpc("owner_attention_ignore_selection", { p_salon: context.currentSalon.id, p_snapshot: body.snapshotId, p_request: body.requestId, p_all: body.all, p_items: items });
    } else if (body.op === "undo" && uuid(body.operationId)) {
      result = await db.rpc("owner_attention_undo", { p_salon: context.currentSalon.id, p_operation: body.operationId });
    } else if (body.op === "ignore-waiting" && uuid(body.visitId) && revision(body.revision) && uuid(body.requestId)) {
      result = await db.rpc("owner_waiting_ignore_reminder", { p_salon: context.currentSalon.id, p_visit: body.visitId, p_revision: body.revision, p_request: body.requestId });
    } else if (body.op === "ignore" && typeof body.item === "string" && body.item.length > 0 && body.item.length <= 180 && body.viewerId === context.user.id) {
      result = await db.rpc("owner_financial_attention_action", { p_salon: context.currentSalon.id, p_item: body.item, p_action: "ignore" });
    } else return fail("Invalid action", 400);
    if (result.error) return fail(result.error.code === "40001" ? "This item changed or selection expired. Refresh before continuing." : result.error.code === "42501" ? "Owner access required" : "Unable to save. Please retry.", result.error.code === "40001" ? 409 : result.error.code === "42501" ? 403 : 503);
    return Response.json(result.data ?? { ok: true }, { headers });
  } catch (error) { if (error instanceof RequestBodyError) return fail(error.message, error.status); return fail("Financial checks could not load. Please retry.", 503); }
}

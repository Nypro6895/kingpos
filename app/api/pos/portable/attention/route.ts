import { portableCounterAttention, portableViewCounterEvents, getPortableWorkspaceReadIdentity } from "@/app/pos/portable/actions";
import { portableSyncFailure } from "@/lib/portable-counter-attention";
import { isSameOriginMutation } from "@/lib/request-origin";
const headers = { "Cache-Control": "private, no-store" };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function failure(error: unknown) {
  const result = portableSyncFailure(error);
  return Response.json({ error: result.code === "retryable" ? "Counter appointments could not be refreshed. Reconnect and try again." : result.message, code: result.code },
    { status: result.code === "auth_required" ? 401 : result.code === "permission" ? 403 : 503, headers });
}
async function matchesIdentity(request: Request) {
  const expected = request.headers.get("x-reylumi-portable-identity");
  return expected === null || expected === await getPortableWorkspaceReadIdentity();
}
function changedIdentity() { return Response.json({ error: "This POS session changed. Sign in again. Saved work has been kept.", code: "auth_required" }, { status: 401, headers }); }
export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const before = query.get("before"), id = query.get("id");
  const limit = Number(query.get("limit") ?? 20);
  if (!Number.isInteger(limit) || limit < 1 || limit > 30 || ((before !== null) !== (id !== null)) ||
      (before !== null && (!Number.isFinite(Date.parse(before)) || !uuid.test(id!))))
    return Response.json({ error: "Invalid appointment page." }, { status: 400, headers });
  try { if (!await matchesIdentity(request)) return changedIdentity(); return Response.json(await portableCounterAttention({ before: before ?? undefined, id: id ?? undefined, limit }), { headers }); }
  catch (error) { return failure(error); }
}
export async function POST(request: Request) {
  if (!isSameOriginMutation(request)) return Response.json({ error: "Invalid request origin." }, { status: 403, headers });
  const text = await request.text();
  if (text.length > 2000) return Response.json({ error: "Too many appointment events." }, { status: 413, headers });
  let input;
  try { input = JSON.parse(text); } catch { return Response.json({ error: "Invalid appointment events." }, { status: 400, headers }); }
  if (!Array.isArray(input?.ids) || input.ids.length > 30 || input.ids.some((id: unknown) => typeof id !== "string" || !uuid.test(id)))
    return Response.json({ error: "Invalid appointment events." }, { status: 400, headers });
  try { if (!await matchesIdentity(request)) return changedIdentity(); return Response.json(await portableViewCounterEvents(input.ids), { headers }); }
  catch (error) { return failure(error); }
}

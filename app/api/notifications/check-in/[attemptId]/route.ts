import { createAuthenticatedSupabaseServerClient } from "@/lib/supabase/server";
import { isSameOriginMutation } from "@/lib/request-origin";
import { readBoundedRequestText, RequestBodyError } from "@/lib/request-body";
import { CHECK_IN_APPROVAL_UNAVAILABLE, isApprovalId, readReportedCheckInApproval } from "@/lib/reported-check-in-approval";

type Context = { params: Promise<{ attemptId: string }> };
const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };
const unavailable = (status = 403) => Response.json({ ok: false, message: CHECK_IN_APPROVAL_UNAVAILABLE }, { status, headers });

export async function GET(_request: Request, { params }: Context) {
  const { attemptId } = await params;
  if (!isApprovalId(attemptId)) return unavailable(400);
  try {
    const client = await createAuthenticatedSupabaseServerClient({ throwOnUnavailable: true });
    if (!client) return unavailable(401);
    const { data, error } = await client.rpc("get_my_reported_check_in_approval", { p_attempt: attemptId });
    if (error) return unavailable(error.code === "42501" ? 403 : error.code === "22023" ? 409 : 503);
    const attempt = readReportedCheckInApproval(data, attemptId);
    return attempt ? Response.json({ ok: true, attempt }, { headers }) : unavailable();
  } catch { return unavailable(503); }
}

export async function POST(request: Request, { params }: Context) {
  if (!isSameOriginMutation(request) || !request.headers.get("content-type")?.startsWith("application/json")) return unavailable(403);
  const { attemptId } = await params;
  if (!isApprovalId(attemptId)) return unavailable(400);
  try {
    const body = await readBoundedRequestText(request, 1024);
    const input = JSON.parse(body);
    if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).some(key => !["accept", "requestId"].includes(key)) || typeof input.accept !== "boolean" || !isApprovalId(input.requestId)) return unavailable(400);
    const client = await createAuthenticatedSupabaseServerClient({ throwOnUnavailable: true });
    if (!client) return unavailable(401);
    const { data, error } = await client.rpc("respond_reported_check_in_approval", { p_attempt: attemptId, p_accept: input.accept, p_request: input.requestId });
    if (error) return unavailable(error.code === "42501" ? 403 : error.code === "22023" ? 409 : 503);
    const attempt = readReportedCheckInApproval(data, attemptId);
    return attempt ? Response.json({ ok: true, attempt }, { headers }) : unavailable();
  } catch (error) { return unavailable(error instanceof RequestBodyError ? error.status : error instanceof SyntaxError ? 400 : 503); }
}

import { isSameOriginMutation } from "@/lib/request-origin";
import { readBoundedRequestText } from "@/lib/request-body";
import { cancelPendingAccountDeletionRecovery } from "@/lib/pending-account-deletion-recovery";
import { ACCOUNT_DELETION_RECOVERY_PATH, ACCOUNT_DELETION_RECEIPT_COOKIE } from "@/lib/pending-account-deletion-recovery";
import { cookies } from "next/headers";

const headers = { "Cache-Control": "private, no-store, max-age=0", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow", Vary: "Cookie, Authorization" };
export async function POST(request: Request) {
  if (!isSameOriginMutation(request)) return Response.json({ cancelled: false }, { status: 403, headers });
  let input: unknown;
  try { input = JSON.parse(await readBoundedRequestText(request, 256)); }
  catch { return Response.json({ cancelled: false }, { status: 400, headers }); }
  if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).length !== 1 || !("action" in input) || input.action !== "cancel") return Response.json({ cancelled: false }, { status: 400, headers });
  try {
    const cancelled = await cancelPendingAccountDeletionRecovery();
    if (cancelled) (await cookies()).set(ACCOUNT_DELETION_RECEIPT_COOKIE, "", { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: ACCOUNT_DELETION_RECOVERY_PATH, maxAge: 0 });
    return Response.json({ cancelled }, { status: cancelled ? 200 : 403, headers });
  } catch { return Response.json({ cancelled: false }, { status: 503, headers }); }
}

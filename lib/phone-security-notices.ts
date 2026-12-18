import "server-only";
import { abuseServiceClient } from "@/lib/abuse-server";
import { sendEmail } from "@/lib/email";

// Run only inside the authenticated delivery worker. A bounded lease allows
// retries if delivery fails or the worker stops before acknowledgement.
export async function dispatchPhoneSecurityNotices() {
  if (process.env.KINGPOS_DISABLE_BACKGROUND_DISPATCH === "1" || process.env.REYLUMI_DISABLE_BACKGROUND_DISPATCH === "1") return;
  const db = abuseServiceClient();
  const { data, error } = await db.rpc("take_phone_security_notices");
  if (error || !Array.isArray(data)) throw Error("Phone notice queue unavailable");
  await Promise.allSettled(data.map(async row => {
    const text = row.subject + ". Review your account phone in Settings. If this was unexpected, secure your login and contact Reylumi support. Never share verification codes.";
    const delivered = await sendEmail({ to: row.email, subject: "Reylumi account security", text, html: "<p>" + text + "</p>" });
    if (delivered.status === "sent") await db.rpc("take_phone_security_notices", { p_sent: row.id });
  }));
}

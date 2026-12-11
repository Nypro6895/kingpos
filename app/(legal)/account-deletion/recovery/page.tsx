import type { Metadata } from "next";
import { connection } from "next/server";
import { cookies } from "next/headers";
import { AccountDeletionRecoveryPanel } from "@/app/account-deletion/recovery/recovery-panel";
import { ACCOUNT_DELETION_RECEIPT_COOKIE, isDeletionReceiptToken, mayShowSignedOutDeletionReceipt, readPendingAccountDeletionRecovery } from "@/lib/pending-account-deletion-recovery";
import { PENDING_MFA_ACCESS_TOKEN_COOKIE } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Account deletion", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function AccountDeletionRecoveryPage() {
  await connection();
  const cookieStore = await cookies();
  const saved = cookieStore.get(ACCOUNT_DELETION_RECEIPT_COOKIE)?.value;
  let savedReceiptToken: string | null = null;
  let context: Awaited<ReturnType<typeof readPendingAccountDeletionRecovery>> = null;
  let unavailable = false;
  try {
    context = await readPendingAccountDeletionRecovery();
    if (!context && isDeletionReceiptToken(saved) && !cookieStore.has(PENDING_MFA_ACCESS_TOKEN_COOKIE)
      && await mayShowSignedOutDeletionReceipt()) savedReceiptToken = saved;
  } catch {
    unavailable = true;
  }
  return <AccountDeletionRecoveryPanel recovery={context?.recovery ?? null} unavailable={unavailable} savedReceiptToken={context ? null : savedReceiptToken} />;
}

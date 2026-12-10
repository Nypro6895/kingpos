import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { withExperiencePage } from "@/components/experience-page";
import { getCurrentKingUser } from "@/lib/users/current-user";
import { isApprovalId } from "@/lib/reported-check-in-approval";
import { ReportedCheckInApprovalClient } from "@/components/check-in/reported-check-in-approval-client";

export const metadata: Metadata = { title: "Confirm salon check-in", robots: { index: false, follow: false }, referrer: "no-referrer" };

async function CheckInApprovalPage({ params }: { params: Promise<{ attemptId: string }> }) {
  const { attemptId } = await params;
  if (!isApprovalId(attemptId)) notFound();
  const user = await getCurrentKingUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/notifications/check-in/${attemptId}`)}`);
  return <ReportedCheckInApprovalClient attemptId={attemptId} viewerId={user.id} />;
}
export default withExperiencePage(CheckInApprovalPage);

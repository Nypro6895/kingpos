"use client";
import { ListingReview } from "../listing-review/slot";
import { SalonName } from "@/components/salon-member-badge";


import Link from "next/link";
import { ReportCaseView } from "../reports/report-case-view";
import { PostSafetyCaseCard } from "../post-safety/case-card";
import { useState, type MouseEvent, type ReactNode } from "react";
import { PLATFORM_ADMIN_PERMISSIONS as P, PLATFORM_REPORT_PRIORITIES } from "@/types/platform-admin";
import type { DashboardDetail } from "@/types/admin-dashboard";
import type { DashboardQueueItem } from "@/lib/admin-dashboard-model";
import { ClaimAttachment } from "../claims/review-controls";
import { VerificationAttachmentButton } from "../verification/attachment-button";
import { SupportComposer } from "../inbox/support-composer";
import { updateSupportThreadAction, resolveSupportDeliveryAction } from "../inbox/actions";
import { SUPPORT_STATUSES, SUPPORT_STATUS_LABELS } from "@/lib/support-rules";
import { DashboardActionForm } from "./dashboard-action-form";
import { dashboardCancelDeletionAction, dashboardLocationNoteAction, dashboardRecoveryAction, reviewDashboardRequestAction } from "./actions";
import type { AdminActionResult } from "../_components/action-form";

function date(value: string | null) {
  if (!value || !Number.isFinite(Date.parse(value))) return "—";
  return new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "America/Chicago" }).format(new Date(value)) + " CT";
}
function Hidden({ name, value }: { name: string; value: string | null }) { return <input type="hidden" name={name} value={value ?? ""} />; }
function Facts({ children }: { children: ReactNode }) { return <dl className="dashboard-facts">{children}</dl>; }
function Fact({ label, children }: { label: string; children: ReactNode }) { return <div><dt>{label}</dt><dd>{children || "—"}</dd></div>; }
function Reason({ name = "reason", label = "Decision reason" }: { name?: string; label?: string }) { return <label>{label}<textarea name={name} required minLength={3} maxLength={1000} rows={2} placeholder="Explain this action…" /></label>; }
function Panel({ title, children }: { title: string; children: ReactNode }) { return <section className="dashboard-detail-section"><h3>{title}</h3>{children}</section>; }

export function DashboardDetailPanel({ data, item, viewerId, onComplete }: { data: DashboardDetail; viewerId?: string; item: DashboardQueueItem; onComplete: (result: AdminActionResult) => void }) {
  const can = (permission: string) => data.permissions.includes(permission);
  const [reviewMode, setReviewMode] = useState("approved");
  function changeDecision(event: MouseEvent<HTMLButtonElement>, next: string) {
    if (next === reviewMode) return;
    const decision = event.currentTarget.closest(".dashboard-detail-section")?.querySelector("form");
    if (decision?.getAttribute("aria-busy") === "true") return;
    if (decision?.dataset.adminDraft === "true" && !window.confirm("Discard the current decision draft and switch actions?")) return;
    setReviewMode(next);
  }
  const [notificationId, setNotificationId] = useState(() => crypto.randomUUID());
  const fullDetails = <Link href={item.href} className="dashboard-link">Open full details ↗</Link>;
  const userLink = (id: string, label: string) => can(P.usersRead) ? <Link href={`/admin/users/${id}`} className="dashboard-link">{label}</Link> : label;

  if (data.kind === "claims" || data.kind === "verification") {
    const row = data.request;
    const isClaim = data.kind === "claims";
    const actionable = row.status === "waiting" && (isClaim || data.latest);
    const canApprove = isClaim ? data.canApprove : data.latest;
    const files = row.attachments ?? [];
    const applicant = isClaim ? data.request.applicant_name || "the applicant" : "the applicant";
    const confirmation = reviewMode === "request_info"
      ? `Send a message to the applicant for ${row.salon_name}? The verification will stay in review.`
      : reviewMode === "needs_info"
        ? `Request information from ${applicant} for ${row.salon_name}? The claim will wait for their reply.`
        : `Confirm ${reviewMode === "approved" ? "approval" : reviewMode === "blocked" ? "blocking further verification requests" : "rejection"} for ${row.salon_name}? The explanation will be visible to ${applicant}.`;
    return <div className="dashboard-detail-grid">
      <Panel title={`${isClaim ? "Ownership claim" : "Verification"} · ${item.reference}`}>
        <Facts><Fact label="Business"><Link className="dashboard-link" href={`/admin/locations/${row.salon_id}`}><SalonName name={row.salon_name} salonId={row.salon_id}/></Link></Fact><Fact label="Applicant">{userLink(row.applicant_user_id, isClaim ? data.request.applicant_name || "Reylumi user" : "View applicant")}</Fact>
          {isClaim && data.request.applicant_email && <Fact label="Email">{data.request.applicant_email}</Fact>}
          <Fact label="Submitted">{date(isClaim ? row.created_at : data.request.submitted_at || row.created_at)}</Fact><Fact label="Status">{row.status.replaceAll("_", " ")}</Fact><Fact label="Address">{row.address}</Fact>
          {isClaim && <Fact label="Phone check">{data.request.phone_verified_at ? "Confirmed" : "Not confirmed"}</Fact>}
        </Facts>
        {isClaim && data.request.support_reason && <p className="dashboard-body">{data.request.support_reason}</p>}
        <details className="dashboard-history"><summary>Request history</summary>{isClaim ? data.request.events?.map((event, i) => <p key={i}>{date(event.created_at)} · {event.event} · {event.reason}</p>) : data.request.decisions?.map((event, i) => <p key={i}>{date(event.created_at)} · {event.decision} · {event.reason}</p>)}</details>
        {fullDetails}
      </Panel>
      <Panel title="Evidence & internal notes">
        {files.length ? <ul className="dashboard-attachments">{files.map(file => <li key={file.path}>{isClaim ? <ClaimAttachment requestId={row.id} path={file.path} name={file.name} /> : <VerificationAttachmentButton requestId={row.id} path={file.path} name={file.name} />}</li>)}</ul> : <p className="dashboard-muted">No documents attached.</p>}
        {data.notes.map(note => <div className="dashboard-note" key={note.id}><p>{note.body}</p><small>{note.author?.display_name || "Admin"} · {date(note.created_at)}</small></div>)}
        {can(P.notesCreate) && <DashboardActionForm action={dashboardLocationNoteAction} onComplete={onComplete} resetOnSuccess><Hidden name="target_type" value="location" /><Hidden name="target_id" value={row.salon_id} /><Hidden name="return_path" value="/admin" /><label>Internal note<textarea name="body" required maxLength={5000} rows={2} placeholder="Add a note to the business record…" /></label><button className="dashboard-button">Save note</button></DashboardActionForm>}
      </Panel>
      <Panel title="Decision">
        {isClaim && row.status === "needs_info" ? (
          <p className="dashboard-muted">Information already requested. {data.request.support_report_id
            ? "Open full details to review the applicant conversation."
            : "Open full details to check the claim status."}</p>
        ) : !actionable ? <p className="dashboard-muted">This request is no longer awaiting a decision. Refresh the queue.</p> : can(P.locationsUpdateStatus) ? <>
          <p className="dashboard-muted">Review the evidence before deciding.</p>
          <div className="dashboard-button-row dashboard-decision-modes"><button type="button" className={`dashboard-button ${reviewMode === "approved" ? "is-selected" : ""}`} disabled={!canApprove} onClick={event => changeDecision(event, "approved")}>Approve{isClaim ? " claim" : ""}</button>{isClaim ? <button type="button" className={`dashboard-button ${reviewMode === "needs_info" ? "is-selected" : ""}`} onClick={event => changeDecision(event, "needs_info")}>Request information</button> : can(P.notificationsSend) && <button type="button" className={`dashboard-button ${reviewMode === "request_info" ? "is-selected" : ""}`} onClick={event => changeDecision(event, "request_info")}>Message applicant</button>}<button type="button" className={`dashboard-button dashboard-button-danger ${reviewMode === "rejected" ? "is-selected" : ""}`} onClick={event => changeDecision(event, "rejected")}>Reject</button>{!isClaim && <button type="button" className={`dashboard-button dashboard-button-danger ${reviewMode === "blocked" ? "is-selected" : ""}`} onClick={event => changeDecision(event, "blocked")}>Block requests</button>}</div>
          {!canApprove && <p className="dashboard-muted">Approval is unavailable. Open full details to check ownership and next steps.</p>}
          {(reviewMode !== "approved" || canApprove) && <DashboardActionForm key={reviewMode} action={reviewDashboardRequestAction} onComplete={result => { if (result.ok) setNotificationId(crypto.randomUUID()); onComplete(result); }} confirmMessage={confirmation}>
            <Hidden name="kind" value={data.kind} /><Hidden name="request_id" value={row.id} /><Hidden name="decision" value={reviewMode} /><Hidden name="notification_request_id" value={notificationId} />
            {reviewMode === "request_info" && <><p className="dashboard-muted">This in-app message does not change verification status.</p><label>Message to applicant<textarea name="body" required maxLength={2000} rows={3} /></label></>}
            {reviewMode === "needs_info" && <p className="dashboard-muted">List the details needed. The claim will wait for the applicant’s reply.</p>}
            <Reason label={reviewMode === "request_info" ? "Internal send reason" : "Explanation visible to the applicant"} />
            {isClaim && <label>Internal note (optional)<textarea name="internal_note" maxLength={2000} rows={2} /></label>}<button className={`dashboard-button ${reviewMode === "rejected" || reviewMode === "blocked" ? "dashboard-button-danger" : "dashboard-button-primary"}`}>{reviewMode === "request_info" ? "Send message" : reviewMode === "needs_info" ? "Request information" : reviewMode === "approved" ? "Approve application" : reviewMode === "blocked" ? "Block verification requests" : "Reject application"}</button>
          </DashboardActionForm>}
        </> : <p className="dashboard-muted">Your role has read-only access to decisions.</p>}
      </Panel>
    </div>;
  }
  if (data.kind === "inbox") {
    const { thread, messages } = data.detail;
    const needsReview = messages.some(message => message.kind === "email_reply" && ["sending", "unknown"].includes(message.delivery_status));
    return <div className="dashboard-detail-grid dashboard-detail-grid-support">
      <Panel title="Conversation"><Facts><Fact label="Customer">{thread.customer_name}</Fact><Fact label="Email">{thread.customer_email}</Fact><Fact label="Received">{date(thread.created_at)}</Fact></Facts><p className="dashboard-body">{thread.message}</p>
        <ListingReview source="thread" sourceId={thread.id} permissions={data.permissions} onChange={message => onComplete({ ok: true, message })} />
        <details className="dashboard-history"><summary>Conversation history ({messages.length})</summary>{messages.map(message => <div className="dashboard-note" key={message.id}><strong>{message.kind.replaceAll("_", " ")} · {message.delivery_status}</strong><p>{message.body}</p><small>{message.actor_name || "Admin"} · {date(message.created_at)}</small>{message.failure_reason && <p className="dashboard-error">{message.failure_reason}</p>}
          {can(P.inboxReply) && message.kind === "email_reply" && ["sending", "unknown"].includes(message.delivery_status) && <DashboardActionForm action={resolveSupportDeliveryAction} onComplete={onComplete} confirmMessage="Record the delivery outcome you verified in the email provider? This does not resend the reply."><Hidden name="message_id" value={message.id} /><label>Verified delivery outcome<select name="outcome"><option value="sent">Accepted by email service</option><option value="failed">Not sent</option></select></label><Reason label="Delivery review reason" /><button className="dashboard-button">Record delivery outcome</button></DashboardActionForm>}
        </div>)}</details>{fullDetails}
        {can(P.reportsRead) && item.linkedCase && <Link href={item.linkedCase.href} className="dashboard-link">Open linked case {item.linkedCase.reference} ↗</Link>}
      </Panel>
      <Panel title="Reply & notes">{can(P.inboxManage) || can(P.inboxReply) ? <>
        {can(P.inboxReply) && (needsReview || thread.status === "spam" || !data.emailReady) &&
          <p className="dashboard-muted">{needsReview ? "Review unconfirmed delivery before replying again." : thread.status === "spam" ? "Email replies are disabled for spam." : "Direct email is not connected."}</p>}
        <SupportComposer key={thread.id} threadId={thread.id} recipient={thread.customer_email} from={data.emailFrom}
          emailReady={data.emailReady} canReply={can(P.inboxReply)} canManage={can(P.inboxManage)}
          assignedToOther={thread.assigned_user_id && thread.assigned_user_id !== viewerId ? data.detail.assignee || "another admin" : null}
          updatedAt={thread.updated_at} blocked={needsReview || thread.status === "spam"} onComplete={onComplete} />
      </> : <p className="dashboard-muted">Your role has read-only access.</p>}</Panel>
      <Panel title="Handling"><p className="dashboard-muted">{data.detail.assignee ? `Assigned to ${data.detail.assignee}` : "Unassigned"}</p>{can(P.inboxManage) && <DashboardActionForm action={updateSupportThreadAction} onComplete={onComplete}><Hidden name="thread_id" value={thread.id} /><Hidden name="expected_updated_at" value={thread.updated_at} /><label>Status<select name="status" defaultValue={thread.status}>{SUPPORT_STATUSES.map(status => <option key={status} value={status}>{SUPPORT_STATUS_LABELS[status]}</option>)}</select></label><label>Assignment<select name="assignment"><option value="keep">Keep current assignment</option><option value="me">Assign to me</option><option value="unassign">Unassign</option></select></label><button className="dashboard-button dashboard-button-primary">Save handling</button></DashboardActionForm>}</Panel>
    </div>;
  }
  if (data.kind === "cases") return <ReportCaseView data={data} permissions={data.permissions} assignees={data.assignees} membershipId={data.membershipId} roleSlug={data.roleSlug} compact onComplete={onComplete}
    listingReview={<ListingReview source="report" sourceId={data.detail.report.id} permissions={data.permissions}
      fallbackSalonId={data.detail.report.subject_location_id} onChange={message => onComplete({ok:true, message})} />}/>;
  if (data.kind === "post_safety") return <PostSafetyCaseCard item={data.detail} viewerId={data.viewerId} canReview={can(P.reportsUpdate)} canSuspend={can(P.usersSuspend)} canContact={can(P.notificationsSend)} onDecision={()=>onComplete({ok:true,message:"Review updated."})}/>;
  if (data.kind === "pending_deletion") {
    const { user } = data.detail;
    return <div className="dashboard-detail-grid">
      <Panel title="Account deletion"><Facts><Fact label="User">{userLink(user.id, user.display_name || "Unnamed user")}</Fact><Fact label="Status">{user.status.replaceAll("_", " ")}</Fact><Fact label="Requested">{date(user.deletion_requested_at ?? null)}</Fact><Fact label="Scheduled for">{date(user.deletion_scheduled_for ?? null)}</Fact></Facts>{fullDetails}</Panel>
      <Panel title="Business access"><Link className="dashboard-link" href={`/admin/users?user=${user.id}&tab=access`}>Review businesses, ownership and access</Link><p className="dashboard-muted">Review ownership before changing the deletion request.</p></Panel>
      <Panel title="Recovery action">{can(P.usersDelete) && user.status === "pending_deletion" ? <DashboardActionForm action={dashboardCancelDeletionAction} onComplete={onComplete} confirmMessage="Cancel the scheduled deletion and restore the previous account status?"><Hidden name="user_id" value={user.id} /><Reason label="Cancellation reason" /><button className="dashboard-button dashboard-button-primary">Cancel pending deletion</button></DashboardActionForm> : <p className="dashboard-muted">{user.status === "pending_deletion" ? "Your role cannot cancel deletion requests." : "This account is no longer pending deletion."}</p>}</Panel>
    </div>;
  }
  const row = data.detail;
  return <div className="dashboard-detail-grid">
    <Panel title={`Account recovery · ${item.reference}`}><Facts><Fact label="Account">{userLink(row.user_id, "View user")}</Fact><Fact label="Request">{row.request_type.replaceAll("_", " ")}</Fact><Fact label="Risk">{row.risk_level}</Fact><Fact label="Created">{date(row.created_at)}</Fact></Facts><p className="dashboard-body">{row.details || "No details provided."}</p>{!can(P.recoveryManage) && fullDetails}<details className="dashboard-history"><summary>Case history</summary>{data.events.map(event => <p key={event.id}>{date(event.created_at)} · {event.event_type.replaceAll("_", " ")} · {event.note}</p>)}</details></Panel>
    <Panel title="Case handling">{can(P.recoveryManage) ? <DashboardActionForm action={dashboardRecoveryAction} onComplete={onComplete}><Hidden name="request_id" value={row.id} /><Hidden name="operation" value="update" /><label>Status<select name="status" defaultValue={row.status}>{["open", "reviewing", "needs_info", "approved", "denied", "resolved", "cancelled"].map(status => <option key={status}>{status}</option>)}</select></label><label>Priority<select name="priority" defaultValue={row.priority}>{PLATFORM_REPORT_PRIORITIES.map(priority => <option key={priority}>{priority}</option>)}</select></label><label>Risk level<select name="risk_level" defaultValue={row.risk_level}>{["unknown", "low", "medium", "high", "critical"].map(risk => <option key={risk}>{risk}</option>)}</select></label><label>Resolution summary<textarea name="resolution_summary" defaultValue={row.resolution_summary ?? ""} maxLength={5000} rows={2} /></label><Reason name="note" label="Handling reason" /><button className="dashboard-button dashboard-button-primary">Save recovery case</button></DashboardActionForm> : <p className="dashboard-muted">Your role has read-only access.</p>}</Panel>
    {can(P.recoveryRead) && can(P.recoveryManage) && <Panel title="Account security">
      <p className="dashboard-muted">Check login activity, trusted devices and the linked support case before securing this account.</p>
      <Link className="dashboard-button" prefetch={false} target="_blank" rel="noopener noreferrer" href={`/admin/recovery?case=${row.id}`}>
        Review account security ↗<span className="sr-only"> in a new tab</span>
      </Link>
    </Panel>}
  </div>;
}

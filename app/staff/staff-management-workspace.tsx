import "server-only";

import { PersonalQrStaffConnector } from "@/app/staff/personal-qr-connector";
import { WorkspaceElement, WorkspaceText } from "@/components/workspace-language";
import { SubmitButton } from "@/components/submit-button";
import { RequestsWorkspace, RequestAccountSearch, RequestForm } from "@/app/staff/requests-workspace";
import { InviteLinkTools } from "@/app/staff/copy-invite-link-button";
import { runStaffSettingsRequest, becomeOwnerStaffInSettings } from "@/app/staff/staff-settings-actions";
import { safeAccountAvatarUrl } from "@/lib/account-avatar";
import { isOwnerMembership } from "@/lib/current-context";
import { hasPermission } from "@/lib/permissions";
import { withSettingsTarget } from "@/lib/settings-target-context";
import { firstStaffParam, staffTeamSettingsHref, type StaffWorkspaceSearchParams } from "@/lib/staff-settings-navigation";
import { getCurrentBusinessContext } from "@/lib/current-context";
import { getCurrentSalonStaffDirectory, STAFF_PERMISSIONS, type StaffDirectoryMember } from "@/lib/staff";
import { getSalonStaffConnectionRequests, searchStaffAccountExact } from "@/lib/staff-salon-connections";
import type { ReactNode } from "react";
import type { SalonStaffConnectionRequestWithDetails, StaffAccountExactSearchResult } from "@/types/staff-salon-connection";

type BadgeTone = "danger" | "dark" | "neutral" | "success" | "warning";

function getInitials(value: string) {
  const parts = value.trim().split(/\s+/).filter(Boolean).slice(0, 2);

  if (parts.length === 0) {
    return "ST";
  }

  return parts.map((part) => part[0]?.toUpperCase()).join("");
}

function formatDateTime(value: string | null | undefined) {
  if (!value) {
    return "Unknown";
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "Unknown";
  }

  return new Intl.DateTimeFormat("en-US", {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(date);
}

function Field({
  label,
  name,
  autoComplete,
  required = false,
  type = "text",
}: {
  label: string;
  name: string;
  autoComplete?: string;
  required?: boolean;
  type?: string;
}) {
  return (
    <label className="block">
      <span className="text-sm font-medium text-zinc-700"><WorkspaceText text={label} /></span>
      <input
        autoComplete={autoComplete}
        className="mt-2 w-full rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-950 outline-none focus:border-zinc-950"
        name={name}
        required={required}
        type={type}
      />
    </label>
  );
}

function Badge({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: BadgeTone;
}) {
  const toneClass = {
    danger: "border-rose-200 bg-rose-50 text-rose-700",
    dark: "border-zinc-950 bg-zinc-950 text-white",
    neutral: "border-zinc-200 bg-zinc-50 text-zinc-700",
    success: "border-emerald-200 bg-emerald-50 text-emerald-700",
    warning: "border-amber-200 bg-amber-50 text-amber-700",
  }[tone];

  return (
    <span
      className={`inline-flex min-h-7 w-fit items-center rounded-md border px-2.5 py-1 text-xs font-medium ${toneClass}`}
    >
      {children}
    </span>
  );
}

function AvatarInitials({
  imageUrl,
  name,
}: {
  imageUrl?: string | null;
  name: string;
}) {
  return (
    <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-zinc-900 text-xs font-semibold text-white">
      {imageUrl ? (
        <WorkspaceElement as="img"
          alt=""
          className="h-full w-full rounded-full object-cover"
          src={imageUrl}
        />
      ) : (
        getInitials(name)
      )}
    </span>
  );
}

function getInviteHref(token: string) {
  return `/staff/invite/${encodeURIComponent(token)}`;
}

function NoticeBanner({
  children,
  tone = "success",
}: {
  children: ReactNode;
  tone?: "danger" | "success";
}) {
  const className =
    tone === "danger"
      ? "border-red-200 bg-red-50 text-red-800"
      : "border-emerald-200 bg-emerald-50 text-emerald-800";

  return (
    <p className={`rounded-md border px-4 py-3 text-sm ${className}`}>
      {children}
    </p>
  );
}

function AddStaffConnectionPanel({
  inviteEmail,
  invitePhone,
  targetStaff,
  targetRequested,
  lookupError,
  lookupResult,
  salonId,
  onInvite,
  staff,
}: {
  inviteEmail: string;
  invitePhone: string;
  targetStaff?: StaffDirectoryMember;
  targetRequested: boolean;
  lookupError?: string | null;
  lookupResult: StaffAccountExactSearchResult | null;
  salonId: string;
  onInvite: (form: FormData) => Promise<void>;
  staff: StaffDirectoryMember[];
}) {
  const searched = Boolean(inviteEmail || invitePhone);
  const unconnectedStaff = staff.filter(
    (member) => member.is_active && !member.account_user_id && !member.user_id,
  );

  if (targetRequested && !targetStaff) return (
    <NoticeBanner tone="danger"><WorkspaceText text="This staff profile cannot receive an invitation. Return to Staff and check whether it is active and unlinked." /></NoticeBanner>
  );

  return (
    <section className="grid gap-3">
      {lookupError ? (
        <NoticeBanner tone="danger"><WorkspaceText text={lookupError} /></NoticeBanner>
      ) : null}

      {targetStaff && <p className="staff-invite-target"><WorkspaceText text="Link to staff profile" /> · <strong>{targetStaff.display_name}</strong></p>}
      <RequestAccountSearch email={inviteEmail} phone={invitePhone} salonId={salonId} targetStaffId={targetStaff?.id} />

      {searched && lookupResult?.status === "ambiguous" ? (
        <NoticeBanner tone="danger">
          <WorkspaceText text="More than one account matched. Refine the email or phone." />
        </NoticeBanner>
      ) : null}

      {searched && lookupResult?.status === "found" ? (
        <RequestForm
          action={onInvite}
          className="grid min-w-0 gap-4 bg-zinc-50 p-4"
        >
          <input name="mode" type="hidden" value="existing_account" />
          <input
            name="account_user_id"
            type="hidden"
            value={lookupResult.account.id}
          />
          <input name="email" type="hidden" value={inviteEmail} />
          <input name="phone" type="hidden" value={invitePhone} />

          <div className="flex items-center gap-3">
            <AvatarInitials
              imageUrl={safeAccountAvatarUrl(lookupResult.account.avatar_url)}
              name={lookupResult.account.display_name ?? "Account"}
            />
            <div>
              <p className="font-medium text-zinc-950">
                <WorkspaceText text={lookupResult.account.display_name ?? "Existing account"} />
              </p>
              <p className="text-sm text-zinc-500">
                <WorkspaceText text={[
                  lookupResult.account.masked_email,
                  lookupResult.account.masked_phone,
                ]
                  .filter(Boolean)
                  .join(" / ") || "Matched account"} />
              </p>
            </div>
          </div>

          {targetStaff ? <input name="staff_id" type="hidden" value={targetStaff.id} /> : <>
          <label className="block">
            <span className="text-sm font-medium text-zinc-700">
              <WorkspaceText text="Staff profile" />
            </span>
            <select
              className="mt-2 w-full rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-950 outline-none focus:border-zinc-950"
              name="staff_id"
            >
              <option value=""><WorkspaceText text="Create a new staff profile" /></option>
              {unconnectedStaff.map((member) => (
                <option key={member.id} value={member.id}>
                  {member.display_name}
                </option>
              ))}
            </select>
          </label>

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Full Name" name="display_name" />
            <Field label="Job Title" name="job_title" />
          </div>
          <label className="flex items-center gap-2 text-sm font-medium text-zinc-700">
            <input
              className="size-4 rounded border-zinc-300"
              defaultChecked
              name="is_active"
              type="checkbox"
            />
            <WorkspaceText text="Active" />
          </label>
          </>}
          <SubmitButton pendingLabel="Processing…"
            className="w-fit rounded-md bg-zinc-950 px-4 py-2 text-sm font-medium text-white"
            type="submit"
          >
            <WorkspaceText text="Send invite" />
          </SubmitButton>
        </RequestForm>
      ) : null}

      {searched && lookupResult?.status === "not_found" ? (
        <RequestForm
          action={onInvite}
          className="grid min-w-0 gap-4 bg-zinc-50 p-4"
        >
          <input name="mode" type="hidden" value="new_account" />
          <input name="email" type="hidden" value={inviteEmail} />
          <input name="phone" type="hidden" value={invitePhone} />
          {targetStaff ? <input name="staff_id" type="hidden" value={targetStaff.id} /> : <>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Field label="Full Name" name="display_name" required />
            </div>
            <Field label="Job Title" name="job_title" />
          </div>
          <label className="flex items-center gap-2 text-sm font-medium text-zinc-700">
            <input
              className="size-4 rounded border-zinc-300"
              defaultChecked
              name="is_active"
              type="checkbox"
            />
            <WorkspaceText text="Active" />
          </label>
          </>}
          <SubmitButton pendingLabel="Saving…"
            className="w-fit rounded-md bg-zinc-950 px-4 py-2 text-sm font-medium text-white"
            type="submit"
          >
            <WorkspaceText text={targetStaff ? "Send invite" : "Create staff and invite"} />
          </SubmitButton>
        </RequestForm>
      ) : null}
    </section>
  );
}

function connectionStatusTone(status: string): BadgeTone {
  if (status === "accepted") {
    return "success";
  }

  if (status === "pending") {
    return "warning";
  }

  if (status === "declined" || status === "revoked" || status === "expired") {
    return "danger";
  }

  return "neutral";
}

function requestApplicantName(request: SalonStaffConnectionRequestWithDetails) {
  return (
    request.account?.display_name ??
    request.account?.masked_email ??
    "Applicant"
  );
}

function requestStaffName(request: SalonStaffConnectionRequestWithDetails) {
  return request.staff?.display_name ?? "Staff profile";
}

function requestContact(request: SalonStaffConnectionRequestWithDetails) {
  const email =
    request.account?.masked_email ||
    request.target_email_normalized ||
    request.staff?.email;
  const phone =
    request.account?.masked_phone ||
    request.target_phone_e164 ||
    request.staff?.phone;
  return [email, phone].filter(Boolean).join(" / ") || "No contact";
}

function EmptyConnectionState({ children }: { children: ReactNode }) {
  return (
    <p className="min-w-0 bg-zinc-50 p-4 text-sm text-zinc-600">
      {children}
    </p>
  );
}

function IncomingApplicationsSection({
  requests,
  onReview,
}: {
  onReview: (form: FormData) => Promise<void>;
  requests: SalonStaffConnectionRequestWithDetails[];
}) {
  if (requests.length === 0) {
    return (
      <EmptyConnectionState><WorkspaceText text="No incoming applications." /></EmptyConnectionState>
    );
  }

  return (
    <div className="grid gap-3">
      {requests.map((request) => (
        <article
          className="grid gap-4 border-b border-zinc-200 bg-white p-4"
          key={request.id}
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <p className="font-semibold text-zinc-950">
                {requestApplicantName(request)}
              </p>
              <p className="mt-1 text-sm text-zinc-500">
                {requestContact(request)}
              </p>
              <p className="mt-1 text-sm text-zinc-600">
                <WorkspaceText text="Requested title:" />{" "}
                <WorkspaceText text={request.requested_job_title ?? "Not specified"} />
              </p>
              {request.message ? (
                <p className="mt-2 rounded-md bg-zinc-50 px-3 py-2 text-sm text-zinc-700">
                  <WorkspaceText text={request.message} />
                </p>
              ) : null}
            </div>
            <Badge tone="warning">
              <WorkspaceText text="Submitted" /> <WorkspaceText text={formatDateTime(request.created_at)} />
            </Badge>
          </div>

          <div className="flex flex-wrap gap-2">
            <RequestForm action={onReview}>
              <input name="request_id" type="hidden" value={request.id} />
              <input name="decision" type="hidden" value="accepted" />
              <SubmitButton pendingLabel="Processing…"
                className="rounded-md bg-zinc-950 px-3 py-2 text-sm font-medium text-white"
                type="submit"
              >
                <WorkspaceText text="Accept" />
              </SubmitButton>
            </RequestForm>

            <RequestForm action={onReview}>
              <input name="request_id" type="hidden" value={request.id} />
              <input name="decision" type="hidden" value="declined" />
              <SubmitButton pendingLabel="Processing…"
                className="rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm font-medium text-zinc-950"
                type="submit"
              >
                <WorkspaceText text="Decline" />
              </SubmitButton>
            </RequestForm>
          </div>
        </article>
      ))}
    </div>
  );
}

function InviteLinkToolsUnavailable() {
  return (
    <div className="flex flex-wrap gap-2">
      <button
        className="rounded-md border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm font-medium text-zinc-400"
        disabled
        type="button"
      >
        <WorkspaceText text="Copy link" />
      </button>
      <button
        className="rounded-md border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm font-medium text-zinc-400"
        disabled
        type="button"
      >
        <WorkspaceText text="QR code" />
      </button>
    </div>
  );
}

function OutgoingInvitationsSection({
  inviteRequestId,
  inviteToken,
  requests,
  onResend,
  onRevoke,
}: {
  onResend: (form: FormData) => Promise<void>;
  onRevoke: (form: FormData) => Promise<void>;
  inviteRequestId?: string;
  inviteToken?: string;
  requests: SalonStaffConnectionRequestWithDetails[];
}) {
  if (requests.length === 0) {
    return (
      <EmptyConnectionState><WorkspaceText text="No outgoing invitations." /></EmptyConnectionState>
    );
  }

  return (
    <div className="grid gap-3">
      {requests.map((request) => {
        const canMutate =
          request.status === "pending" || request.status === "expired";
        const currentToken =
          inviteRequestId === request.id ? inviteToken : null;
        const currentInviteHref = currentToken
          ? getInviteHref(currentToken)
          : null;

        return (
          <article
            className="grid gap-3 border-b border-zinc-200 bg-white p-4"
            key={request.id}
          >
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <p className="font-semibold text-zinc-950">
                  {requestStaffName(request)}
                </p>
                <p className="mt-1 text-sm text-zinc-500">
                  {requestContact(request)}
                </p>
                <p className="mt-1 text-sm text-zinc-600">
                  <WorkspaceText text="Sent" /> <WorkspaceText text={formatDateTime(request.created_at)} /> <WorkspaceText text="· Expires" />{" "}
                  <WorkspaceText text={formatDateTime(request.expires_at)} />
                </p>
              </div>
              <Badge tone={connectionStatusTone(request.status)}>
                <WorkspaceText text={request.status} />
              </Badge>
            </div>

            {currentInviteHref ? (
              <input
                className="min-h-10 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-zinc-950"
                readOnly
                value={currentInviteHref}
              />
            ) : null}

            <div className="flex flex-wrap gap-2">
              <RequestForm action={onResend}>
                <input name="request_id" type="hidden" value={request.id} />
                <SubmitButton pendingLabel="Processing…"
                  className="rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm font-medium text-zinc-950 disabled:cursor-not-allowed disabled:opacity-50"
                  disabled={!canMutate}
                  type="submit"
                >
                  <WorkspaceText text="Resend" />
                </SubmitButton>
              </RequestForm>
              {currentInviteHref ? (
                <InviteLinkTools value={currentInviteHref} />
              ) : (
                <InviteLinkToolsUnavailable />
              )}
              <RequestForm action={onRevoke}>
                <input name="request_id" type="hidden" value={request.id} />
                <SubmitButton pendingLabel="Processing…"
                  className="rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm font-medium text-zinc-950 disabled:cursor-not-allowed disabled:opacity-50"
                  disabled={request.status !== "pending"}
                  type="submit"
                >
                  <WorkspaceText text="Cancel" />
                </SubmitButton>
              </RequestForm>
            </div>
            {!currentToken ? (
              <p className="text-xs text-zinc-500">
                <WorkspaceText text="Resend to email the invite again and refresh the copy/QR link." />
              </p>
            ) : null}
          </article>
        );
      })}
    </div>
  );
}

function ConnectionHistorySection({
  requests,
}: {
  requests: SalonStaffConnectionRequestWithDetails[];
}) {
  if (requests.length === 0) {
    return (
      <EmptyConnectionState><WorkspaceText text="No connection history yet." /></EmptyConnectionState>
    );
  }

  return (
    <div className="grid gap-3">
      {requests.map((request) => (
        <article
          className="border-b border-zinc-200 bg-white p-4"
          key={request.id}
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="font-semibold text-zinc-950">
                {request.direction === "staff_application"
                  ? requestApplicantName(request)
                  : requestStaffName(request)}
              </p>
              <p className="mt-1 text-sm text-zinc-500">
                {requestContact(request)}
              </p>
            </div>
            <Badge tone={connectionStatusTone(request.status)}>
              <WorkspaceText text={request.status} />
            </Badge>
          </div>
          <p className="mt-3 text-sm text-zinc-600">
            <WorkspaceText text={request.direction === "staff_application"
              ? "Application"
              : "Invitation"} />{" "}
            <WorkspaceText text="· Updated" /> <WorkspaceText text={formatDateTime(request.updated_at)} />
          </p>
        </article>
      ))}
    </div>
  );
}

function StaffConnectionRequestsSection({
  feedback,
  canManageLinkCodes,
  initialInvite,
  inviteEmail,
  invitePhone,
  inviteRequestId,
  inviteStaffId,
  inviteToken,
  lookupError,
  lookupResult,
  requests,
  staff,
  salonId,
  viewerId,
}: {
  salonId: string;
  viewerId: string;
  feedback?: ReactNode;
  canManageLinkCodes: boolean;
  initialInvite: boolean;
  inviteEmail: string;
  invitePhone: string;
  inviteRequestId?: string;
  inviteStaffId?: string;
  inviteToken?: string;
  lookupError?: string | null;
  lookupResult: StaffAccountExactSearchResult | null;
  requests: SalonStaffConnectionRequestWithDetails[];
  staff: StaffDirectoryMember[];
}) {
  const incomingApplications = requests.filter(
    (request) =>
      request.direction === "staff_application" && request.status === "pending",
  );
  const outgoingInvitations = requests.filter(
    (request) =>
      request.direction === "salon_invite" &&
      (request.status === "pending" || request.status === "expired"),
  );
  const history = requests.filter(
    (request) =>
      request.status !== "pending" &&
      !(request.direction === "salon_invite" && request.status === "expired"),
  );

  const entries = [
    ...incomingApplications.map((request) => ({
      id: request.id,
      group: "applications" as const,
      name: requestApplicantName(request),
      contact: requestContact(request),
      status: request.status,
      kind: "Application",
      date: formatDateTime(request.created_at),
      detail: <IncomingApplicationsSection requests={[request]} onReview={runStaffSettingsRequest.bind(null, salonId, "review")} />,
    })),
    ...outgoingInvitations.map((request) => {
      const isLinkCode = request.connection_method === "link_code";
      const member = staff.find(person => person.id === request.staff_id);
      const linkCode = isLinkCode && canManageLinkCodes && member?.is_active && !member.account_user_id && !member.user_id ? {
        salonId,
        staffId: member.id,
        staffName: requestStaffName(request),
        hasContact: Boolean(member.phone?.trim() || member.email?.trim()),
        request: { id: request.id, expiresAt: request.expires_at, expired: request.status === "expired" },
      } : undefined;
      return {
        id: request.id,
        group: "invitations" as const,
        name: requestStaffName(request),
        contact: requestContact(request),
        status: request.status,
        kind: isLinkCode ? "Staff link code" : "Invitation",
        date: formatDateTime(request.updated_at),
        linkCode,
        detail: isLinkCode ? <ConnectionHistorySection requests={[request]} /> : (
          <OutgoingInvitationsSection
            requests={[request]}
            onResend={runStaffSettingsRequest.bind(null, salonId, "resend")}
            onRevoke={runStaffSettingsRequest.bind(null, salonId, "revoke")}
            inviteRequestId={inviteRequestId}
            inviteToken={inviteToken}
          />
        ),
      };
    }),
    ...history.map((request) => ({
      id: request.id,
      group: "history" as const,
      name:
        request.direction === "staff_application"
          ? requestApplicantName(request)
          : requestStaffName(request),
      contact: requestContact(request),
      status: request.status,
      kind:
        request.direction === "staff_application"
          ? "Application"
          : "Invitation",
      date: formatDateTime(request.updated_at),
      detail: <ConnectionHistorySection requests={[request]} />,
    })),
  ];
  const targetStaff = staff.find(member => member.id === inviteStaffId && member.is_active && !member.account_user_id && !member.user_id);
  const invitation = <AddStaffConnectionPanel
    salonId={salonId}
    onInvite={runStaffSettingsRequest.bind(null, salonId, "invite")}
    inviteEmail={inviteEmail}
    invitePhone={invitePhone}
    lookupError={lookupError}
    lookupResult={lookupResult}
    staff={staff}
    targetStaff={targetStaff}
    targetRequested={Boolean(inviteStaffId)}
  />;
  return (
    <RequestsWorkspace
      key={`${inviteStaffId ?? ""}:${initialInvite}:${inviteEmail}:${invitePhone}:${inviteToken ?? ""}:${inviteRequestId ?? ""}`}
      feedback={feedback}
      entries={entries}
      initialInvite={initialInvite || Boolean(inviteEmail || invitePhone)}
      settingsPane
      canManageLinkCodes={canManageLinkCodes}
      initialRequest={entries.some(entry => entry.id === inviteRequestId) ? inviteRequestId : undefined}
      invite={inviteStaffId && !targetStaff ? invitation : (
        <PersonalQrStaffConnector salonId={salonId} viewerId={viewerId} targetStaff={targetStaff ? { id: targetStaff.id, name: targetStaff.display_name } : undefined} closeHref={staffTeamSettingsHref(salonId, {}, "staff-requests")} inviteTabs>
          {invitation}
        </PersonalQrStaffConnector>
      )}
    />
  );
}

export async function StaffManagementTools({ salonId, params }: { salonId: string; params: StaffWorkspaceSearchParams }) {
  try {
    return await withSettingsTarget(salonId, async () => {
      const context = await getCurrentBusinessContext();
      if (!context.user || !await hasPermission(STAFF_PERMISSIONS.manage, context)) return null;

      const initialInvite = firstStaffParam(params.invite) === "1";
      const inviteEmail = firstStaffParam(params.invite_email)?.trim() ?? "";
      const invitePhone = firstStaffParam(params.invite_phone)?.trim() ?? "";
      const inviteRequestId = firstStaffParam(params.invite_request);
      const inviteStaffId = firstStaffParam(params.invite_staff);
      const inviteToken = firstStaffParam(params.invite_token);
      const connectionError = firstStaffParam(params.connection_error) ?? firstStaffParam(params.error);
      const connectionNotice = firstStaffParam(params.connection_notice);
      const [directory, { requests }] = await Promise.all([
        getCurrentSalonStaffDirectory(context),
        getSalonStaffConnectionRequests(),
      ]);

      let lookupResult: StaffAccountExactSearchResult | null = null;
      let lookupError: string | null = null;
      if (inviteEmail || invitePhone) {
        try {
          lookupResult = await searchStaffAccountExact({ email: inviteEmail || null, phone: invitePhone || null });
        } catch (error) {
          lookupError = error instanceof Error ? error.message : "Account lookup failed.";
        }
      }

      const canBecomeStaff = isOwnerMembership(context.currentMembership) && !directory.staff.some(
        (member) => member.account_user_id === context.user?.id ||
          Boolean(context.user?.auth_user_id && member.user_id === context.user.auth_user_id),
      );
      const feedback = connectionError ? (
        <NoticeBanner tone="danger"><WorkspaceText text={connectionError} /></NoticeBanner>
      ) : connectionNotice ? <NoticeBanner><WorkspaceText text={connectionNotice} /></NoticeBanner> : null;
      return <div className="grid gap-4">
        <StaffConnectionRequestsSection
          feedback={feedback}
          canManageLinkCodes={isOwnerMembership(context.currentMembership)}
          salonId={salonId}
          viewerId={context.user.id}
          initialInvite={initialInvite}
          inviteEmail={inviteEmail}
          invitePhone={invitePhone}
          inviteRequestId={inviteRequestId}
          inviteStaffId={inviteStaffId}
          inviteToken={inviteToken}
          lookupError={lookupError}
          lookupResult={lookupResult}
          requests={requests}
          staff={directory.staff}
        />
        {canBecomeStaff ? <form action={becomeOwnerStaffInSettings.bind(null, salonId)}>
          <SubmitButton pendingLabel="Processing…" type="submit" className="min-h-11 text-sm font-medium text-zinc-700 underline-offset-2 hover:underline">
            <WorkspaceText text="Be staff" />
          </SubmitButton>
        </form> : null}
      </div>;
    }, "manage");
  } catch {
    return <p role="alert" className="text-sm text-red-700"><WorkspaceText text="Staff requests could not be loaded. Reopen Team to try again." /></p>;
  }
}

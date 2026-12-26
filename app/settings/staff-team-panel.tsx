"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Sheet } from "@/app/my-place/place-ui";
import { StaffAccountSettings } from "@/app/staff/staff-account-settings";
import { StaffLinkCodeDialog, type StaffLinkCodeTarget } from "@/app/staff/staff-link-code-dialog";
import { StaffPublicProfileEditor } from "@/app/staff/staff-public-profile-editor";
import { StaffBookingLink } from "@/components/booking-ui/staff-booking-link";
import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
import { getAppLocalHost } from "@/lib/app-local-host";
import { salonSetupHref } from "@/lib/salon-setup-navigation";
import { searchTextMatches } from "@/lib/search-normalization";
import type { StaffDirectoryMember } from "@/lib/staff";
import { getStaffLegalName, staffHasPersonalAccount } from "@/lib/staff-legal-name";
import { staffTeamSettingsHref, type StaffWorkspaceSearchParams } from "@/lib/staff-settings-navigation";
import { DeleteUnusedButton } from "./delete-unused-button";
import { resetDirectStaffPasscode } from "./direct-pos-actions";
import { saveDirectStaff } from "./direct-settings-actions";
import { checked, Check, Field, InlineForm, SettingsFieldGroup, SettingsIdentity, text, type DirectData } from "./direct-settings-ui";
import { SettingsChildPage, useSettingsChildNavigation } from "./settings-child-pages";
import { saveSettingsPublicTeamOrder } from "./settings-extra-actions";
import { SettingsReorderList, useSettingsMenuDismissal } from "./settings-reorder-list";
import { saveStaffCustomerContacts } from "./staff-customer-contact-actions";
import "./settings-team-compact.css";
import "./settings-staff-workspace.css";

type TeamData = Extract<DirectData, { kind: "staff-team" }>;

function subscribeToStaffLink(listener: () => void) {
  window.addEventListener("hashchange", listener);
  window.addEventListener("popstate", listener);
  return () => {
    window.removeEventListener("hashchange", listener);
    window.removeEventListener("popstate", listener);
  };
}

function staffIdFromFragment() {
  return /^#staff-([\da-f-]{36})(?:\/|$)/i.exec(window.location.hash)?.[1] ?? "";
}

function memberName(staff: StaffDirectoryMember) {
  return staff.staff_profile_display_name || staff.display_name;
}

function StaffPane({
  id, title, children, parentTitle = "Staff", defer = true, member, memberBookingReady, actions,
}: {
  id: string; title: string; children: ReactNode; parentTitle?: string; defer?: boolean; member?: StaffDirectoryMember; memberBookingReady?: boolean; actions?: ReactNode;
}) {
  const navigation = useSettingsChildNavigation();
  const heading = useRef<HTMLHeadingElement>(null);
  const isOpen = Boolean(navigation?.inPath(id));
  useEffect(() => {
    const element = heading.current;
    if (!isOpen || !element) return;
    const bounds = element.getBoundingClientRect();
    if (bounds.top < 0 || bounds.bottom > window.innerHeight) element.scrollIntoView({ block: "start" });
    element.focus({ preventScroll: true });
  }, [isOpen]);
  return (
    <SettingsChildPage inline id={id} title={title} defer={defer}>
      <header className="staff-workspace-pane-header">
        <button type="button" className="staff-workspace-back" onClick={() => navigation?.close(id)}>‹ <WorkspaceText text={parentTitle} /></button>
        <h3 className="staff-workspace-heading-copy" ref={heading} tabIndex={-1}>{member ? title : <WorkspaceText text={title} />}</h3>
        {actions}
      </header>
      {member && <div className="staff-workspace-profile-strip">
        <span className="settings-identity-avatar" aria-hidden="true">{member.staff_profile_avatar_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={member.staff_profile_avatar_url} alt="" />
        ) : title.split(/\s+/).slice(0, 2).map(part => part[0]).join("")}</span>
        <span>{member.job_title || <WorkspaceText text="Staff" />}</span>
        <span className="staff-workspace-status" data-status={member.is_active && memberBookingReady ? "ready" : member.is_active && member.online_booking_enabled ? "setup" : "neutral"}>
          <WorkspaceText text={!member.is_active ? "Inactive" : memberBookingReady ? "Online ready" : member.online_booking_enabled ? "Needs setup" : "Online off"} />
        </span>
      </div>}
      {children}
    </SettingsChildPage>
  );
}

export function TeamSettingsPanel({
  data,
  onSaved,
  requestTools,
  accessTools,
  initialAddStaff = false,
  initialStaffQuery = "",
}: {
  data: TeamData;
  onSaved: () => Promise<void>;
  requestTools?: ReactNode;
  accessTools?: ReactNode;
  initialAddStaff?: boolean;
  initialStaffQuery?: string;
}) {
  const __vt = useWorkspaceTranslation();
  const navigation = useSettingsChildNavigation();
  const open = navigation?.open;
  const root = useRef<HTMLDivElement>(null);
  useSettingsMenuDismissal(root);
  const editRevisions = useRef(new Map<string, string>());
  const creationRequestId = useRef<string | null>(null);
  const [created, setCreated] = useState<{ id: string; needsBooking: boolean } | null>(null);
  const [reloadingCreated, setReloadingCreated] = useState(false);
  const [activeDrafts, setActiveDrafts] = useState<Record<string, boolean | undefined>>({});
  const [query, setQuery] = useState(initialStaffQuery);
  const [lastQuery, setLastQuery] = useState(initialStaffQuery);
  const openingHostedRequests = useRef(false);
  const [requestOpenError, setRequestOpenError] = useState<{ source: string; href: string } | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<StaffDirectoryMember | null>(null);
  const [linkCodeTarget, setLinkCodeTarget] = useState<StaffLinkCodeTarget | null>(null);
  const [recentCodes, setRecentCodes] = useState<Record<string, StaffLinkCodeTarget["request"]>>({});
  const linkedStaffId = useSyncExternalStore(subscribeToStaffLink, staffIdFromFragment, () => "");
  if (lastQuery !== initialStaffQuery) {
    setLastQuery(initialStaffQuery);
    setQuery(initialStaffQuery);
  }
  useEffect(() => {
    if (initialAddStaff && data.canManage) open?.("staff-new");
  }, [data.canManage, initialAddStaff, open]);

  const activePane = (id: string) => navigation?.inPath(id) ?? false;
  const requestsId = "staff-requests";
  const anyPane = ["staff-new", requestsId, "staff-public-order", "staff-customer-contacts", "staff-booking-access"].some(activePane) ||
    data.staff.some(staff => activePane("staff-" + staff.id));
  const matchedStaff = data.staff.filter(staff => staff.id === linkedStaffId || activePane("staff-" + staff.id) || searchTextMatches([
    staff.display_name, staff.staff_profile_display_name, staff.first_name, staff.last_name,
    staff.job_title, staff.phone, staff.email, staff.connected_user?.display_name,
    staff.connected_user?.phone, staff.connected_user?.email,
  ], query));
  const active = matchedStaff.filter(staff => staff.is_active);
  const inactive = matchedStaff.filter(staff => !staff.is_active);
  const pendingRequests = data.requests.filter(request => request.direction === "staff_application" && request.status === "pending").length;
  const createdInDirectory = created && data.staff.some(staff => staff.id === created.id);
  const addOpen = activePane("staff-new");
  const close = navigation?.close;
  useEffect(() => {
    if (addOpen && createdInDirectory && created) {
      close?.("staff-new");
      open?.("staff-" + created.id);
    }
  }, [addOpen, close, created, createdInDirectory, open]);

  function startAdd() {
    if (createdInDirectory) {
      setCreated(null);
      creationRequestId.current = null;
    }
    open?.("staff-new");
  }

  function editor(staff?: StaffDirectoryMember, related?: (access: ReactNode) => ReactNode) {
    const draftKey = staff?.id ?? "new";
    const isActive = activeDrafts[draftKey] ?? staff?.is_active ?? true;
    function clearBaseline() {
      editRevisions.current.delete(draftKey);
      setActiveDrafts(previous => ({ ...previous, [draftKey]: undefined }));
    }
    const access = <details className="staff-workspace-disclosure" open={staff ? undefined : true}>
      <summary><WorkspaceText text={staff ? "POS & posting permissions" : "Staff access & booking"} /></summary>
      <fieldset className="staff-workspace-access" disabled={!isActive}>
        <Check name="pos_enabled" label={__vt("Allow POS access")} checked={staff?.pos_enabled ?? true} />
        {staff ? (
          <Check name="salon_profile_content_posting_enabled" label={__vt("Allow salon content posts")} checked={staff.salon_profile_content_posting_enabled} />
        ) : (
          <Check name="online_booking_enabled" label={__vt("Allow online booking")} checked />
        )}
      </fieldset>
    </details>;
    return (
      <div onChangeCapture={event => {
        if (staff && !editRevisions.current.has(draftKey)) editRevisions.current.set(draftKey, staff.updated_at);
        if (event.target instanceof HTMLInputElement && event.target.name === "is_active") {
          const next = event.target.checked;
          setActiveDrafts(previous => ({ ...previous, [draftKey]: next }));
        }
      }}>
      <InlineForm
        key={staff?.id ?? "new"}
        className="staff-workspace-editor"
        label={__vt(staff ? "Save staff" : "Create staff")}
        onSaved={async () => {
          clearBaseline();
          await onSaved();
        }}
        onCancel={clearBaseline}
        save={async (form) => {
          const common = {
            display_name: text(form, "display_name"),
            first_name: text(form, "first_name") || null,
            last_name: text(form, "last_name") || null,
            phone: text(form, "phone") || null,
            email: text(form, "email") || null,
            job_title: text(form, "job_title") || null,
            address_line1: text(form, "address_line1") || null,
            address_line2: text(form, "address_line2") || null,
            city: text(form, "city") || null,
            state: text(form, "state") || null,
            postal_code: text(form, "postal_code") || null,
            is_active: checked(form, "is_active"),
            pos_enabled: checked(form, "pos_enabled"),
            online_booking_enabled: !staff && checked(form, "online_booking_enabled"),
          };
          const result = await saveDirectStaff(
            data.salonId,
            staff
              ? {
                  ...common,
                  staff_id: staff.id,
                  expected_staff_updated_at: editRevisions.current.get(staff.id) ?? staff.updated_at,
                  online_booking_enabled: undefined,
                  salon_profile_content_posting_enabled: checked(
                    form,
                    "salon_profile_content_posting_enabled",
                  ),
                }
              : { ...common, creation_request_id: creationRequestId.current ??= crypto.randomUUID() },
          );
          if (result.ok && !staff) setCreated({ id: result.staffId, needsBooking: common.is_active && common.online_booking_enabled });
          return result;
        }}
      >
        <div className={staff ? "staff-workspace-editor-grid" : undefined}>
        <div className="staff-workspace-primary">
        <SettingsFieldGroup title="Staff identity & contact">
          <div className="staff-workspace-contact-grid">
            <Field name="display_name" label={__vt("Display name")} value={staff?.display_name} required />
            <Field name="job_title" label={__vt("Position")} value={staff?.job_title} />
            <Field name="phone" label={__vt("Phone")} type="tel" value={staff?.phone} />
            <Field name="email" label={__vt("Email")} type="email" value={staff?.email} />
            {staff && staffHasPersonalAccount(staff) ? (
              <p className="staff-workspace-legal text-sm text-zinc-600">
                <WorkspaceText text="Legal name:" /> {getStaffLegalName(staff) || <WorkspaceText text="Not set" />}{" "}
                <span className="staff-workspace-legal-source">(<WorkspaceText text="from their Personal account" />)</span>
              </p>
            ) : <>
              <Field name="first_name" label={__vt("Legal first name")} value={staff?.first_name} />
              <Field name="last_name" label={__vt("Legal last name")} value={staff?.last_name} />
            </>}
          </div>
          <details className="staff-workspace-disclosure">
            <summary><span><WorkspaceText text="Address" /></span><small>{staff?.address_line1 || <WorkspaceText text="Optional" />}</small></summary>
            <Field name="address_line1" label={__vt("Street address")} value={staff?.address_line1} />
            <Field name="address_line2" label={__vt("Address line 2")} value={staff?.address_line2} />
            <div className="staff-workspace-address-grid">
              <Field name="city" label={__vt("City")} value={staff?.city} />
              <Field name="state" label={__vt("State")} value={staff?.state} />
              <Field name="postal_code" label={__vt("ZIP")} value={staff?.postal_code} />
            </div>
          </details>
        </SettingsFieldGroup>
        <Check name="is_active" label={__vt("Active staff")} checked={staff?.is_active ?? true} />
        {!staff && access}
        </div>
        {related?.(access)}
        </div>
      </InlineForm>
      </div>
    );
  }

  function rosterRow(staff: StaffDirectoryMember) {
    const id = "staff-" + staff.id;
    const ready = data.setup.readinessByStaffId[staff.id]?.ready;
    return <li key={staff.id} className="staff-workspace-list-item">
      {data.canManage ? <button className="staff-workspace-member" type="button" data-staff-row aria-controls={id + "-body"} aria-current={activePane(id) ? "page" : undefined} onClick={() => open?.(id)}>
        {rosterIdentity(staff, ready)}<span aria-hidden="true">›</span>
      </button> : <div className="staff-workspace-member" data-staff-row>{rosterIdentity(staff, ready)}</div>}
      {connectionAction(staff, true)}
    </li>;
  }

  function rosterIdentity(staff: StaffDirectoryMember, ready?: boolean) {
    return <>
        <SettingsIdentity name={memberName(staff)} imageUrl={staff.staff_profile_avatar_url} subtitle={staff.job_title || __vt("Staff")} />
        <span className="staff-workspace-status" data-status={staff.is_active && ready ? "ready" : staff.is_active && staff.online_booking_enabled ? "setup" : "neutral"}>
          <WorkspaceText text={!staff.is_active ? "Inactive" : ready ? "Online ready" : staff.online_booking_enabled ? "Needs setup" : "Online off"} />
        </span>
    </>;
  }

  async function openHostedRequests(href: string, source: string) {
    if (openingHostedRequests.current) return;
    const account = source === "roster" ? null : document.getElementById("staff-" + source + "-account-body");
    const dirty = Array.from(account?.querySelectorAll('[data-settings-dirty="true"]') ?? []).some(form => form.getClientRects().length > 0);
    if (dirty && !window.confirm(__vt("You have unsaved changes. Leave this section?"))) return;
    const target = new URL(href, window.location.href);
    target.searchParams.set("hosted", "1");
    setRequestOpenError(null);
    openingHostedRequests.current = true;
    try {
      await getAppLocalHost().openOnline(target.pathname + target.search + target.hash);
    } catch {
      setRequestOpenError({ source, href });
    } finally {
      openingHostedRequests.current = false;
    }
  }

  function requestError(source: string) {
    if (requestOpenError?.source !== source) return null;
    return <p role="alert" className="text-sm text-red-700">
      <WorkspaceText text="Staff invitations could not open. Check your connection and try again." />{" "}
      <button type="button" className="min-h-11 underline" onClick={() => void openHostedRequests(requestOpenError.href, source)}><WorkspaceText text="Retry" /></button>
    </p>;
  }

  function requestLink(staffId: string, params: StaffWorkspaceSearchParams, label: string, key = label, compact = false) {
    const href = staffTeamSettingsHref(data.salonId, params, requestsId);
    const className = compact ? "staff-workspace-connect" : "staff-workspace-row";
    const content = <><span><WorkspaceText text={label} /></span>{!compact && <span aria-hidden="true">›</span>}</>;
    return !requestTools && getAppLocalHost().isNative
      ? <button key={key} type="button" className={className} onClick={() => void openHostedRequests(href, staffId)}>{content}</button>
      : <Link key={key} className={className} href={href}>{content}</Link>;
  }

  function connectionAction(staff: StaffDirectoryMember, compact = false) {
    if (!data.canManageLinkCodes || !staff.is_active || staffHasPersonalAccount(staff)) return null;
    const invitations = data.requests.filter(request => request.staff_id === staff.id && request.direction === "salon_invite");
    const pending = invitations.find(request => request.status === "pending");
    const recent = recentCodes[staff.id];
    if (!recent && pending && pending.connection_method !== "link_code") {
      return requestLink(staff.id, { invite_request: pending.id }, "Review staff invitation", pending.id, compact);
    }
    const prior = pending?.connection_method === "link_code" ? pending
      : invitations.find(request => request.connection_method === "link_code" && request.status === "expired");
    const request = recent ?? (prior ? { id: prior.id, expiresAt: prior.expires_at, expired: prior.status === "expired" } : undefined);
    const label = request ? "View link code" : "Connect staff";
    return <button type="button" className={compact ? "staff-workspace-connect" : "staff-workspace-row"} onClick={() => {
      setLinkCodeTarget({
        salonId: data.salonId,
        staffId: staff.id,
        staffName: memberName(staff),
        hasContact: Boolean(staff.email?.trim() || staff.phone?.trim()),
        request,
      });
    }}><span><WorkspaceText text={label} />{compact && <span className="sr-only"> · {memberName(staff)}</span>}</span>{!compact && <span aria-hidden="true">›</span>}</button>;
  }

  function openStaffContact(staffId: string) {
    setLinkCodeTarget(null);
    const id = "staff-" + staffId;
    if (activePane(id + "-account")) navigation?.close(id + "-account");
    else if (!activePane(id)) open?.(id);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const editor = document.getElementById(id);
      const field = editor?.querySelector<HTMLInputElement>('input[name="email"]');
      field?.focus();
    }));
  }

  function showRequests() {
    if (requestTools) open?.(requestsId);
    else void openHostedRequests(staffTeamSettingsHref(data.salonId, {}, requestsId), "roster");
  }

  return (
    <div ref={root} className="settings-team-compact staff-workspace" data-pane-open={anyPane}>
      <div className="staff-workspace-roster">
        <div className="staff-workspace-header">
          <h2><WorkspaceText text="Staff" /></h2>
          <div className="staff-workspace-toolbar">
          {data.canManage && <button type="button" className="settings-team-new" onClick={startAdd}>+ <WorkspaceText text="Add staff" /></button>}
          {(accessTools || data.canManagePublicTeam && data.canManage || data.canManageCustomerContacts) && (
            <details className="settings-row-menu">
              <summary aria-label={__vt("Staff tools")}>⋯</summary>
              <div>
                {accessTools && <button type="button" onClick={event => { event.currentTarget.closest("details")?.removeAttribute("open"); open?.("staff-booking-access"); }}><WorkspaceText text="Booking & posting access" /></button>}
                {data.canManage && data.canManagePublicTeam && <button type="button" onClick={event => { event.currentTarget.closest("details")?.removeAttribute("open"); open?.("staff-public-order"); }}><WorkspaceText text="Public team order" /></button>}
                {data.canManageCustomerContacts && <button type="button" onClick={event => { event.currentTarget.closest("details")?.removeAttribute("open"); open?.("staff-customer-contacts"); }}><WorkspaceText text="Customer contact access" /></button>}
              </div>
            </details>
          )}
          </div>
        </div>
        <label className="settings-team-search">
          <span className="sr-only"><WorkspaceText text="Search staff" /></span>
          <input type="search" value={query} placeholder={__vt("Search staff")} onChange={event => setQuery(event.target.value)} />
        </label>
        {data.canManage && (
          <button type="button" className="staff-workspace-requests staff-workspace-row" aria-current={activePane(requestsId) ? "page" : undefined} onClick={showRequests}>
            <span><WorkspaceText text="Staff invitations and requests" /></span>
            {pendingRequests > 0 && <span className="staff-workspace-status" data-status="setup">{pendingRequests} <WorkspaceText text="to review" /></span>}
            <span aria-hidden="true">›</span>
          </button>
        )}
        {requestError("roster")}
        {!data.canManage && !accessTools && <p className="staff-workspace-read-only"><WorkspaceText text="This role can only view the staff list." /></p>}
        {!data.staff.length && <p className="text-sm text-zinc-500"><WorkspaceText text="No staff yet." /></p>}
        {linkedStaffId && !data.staff.some(staff => staff.id === linkedStaffId) ? (
          <p role="status"><WorkspaceText text="This staff member is no longer available in this salon." /></p>
        ) : query && !matchedStaff.length ? <p role="status"><WorkspaceText text="No matching staff." /></p> : null}
        {active.length > 0 && <div><h3 className="staff-workspace-roster-label"><WorkspaceText text="Active staff" /></h3><ul className="staff-workspace-list" aria-label={__vt("Active staff")}>{active.map(rosterRow)}</ul></div>}
        {inactive.length > 0 && <details className="staff-workspace-disclosure" open={query || inactive.some(staff => activePane("staff-" + staff.id)) ? true : undefined}>
          <summary><WorkspaceText text="Inactive staff" /> <small>{inactive.length}</small></summary>
          <ul className="staff-workspace-list">{inactive.map(rosterRow)}</ul>
        </details>}
      </div>
      <div className="staff-workspace-panes">
        {data.canManage && <StaffPane id="staff-new" title="New staff">
          {created ? <div className="staff-workspace-create-result">
            <p role="status"><WorkspaceText text="Staff profile created. Reload Staff to open it." /></p>
            <button type="button" className="staff-workspace-back" disabled={reloadingCreated} onClick={async () => {
              setReloadingCreated(true);
              try { await onSaved(); } catch { /* Keep the creation receipt available. */ }
              finally { setReloadingCreated(false); }
            }}><WorkspaceText text={reloadingCreated ? "Loading…" : "Reload saved values"} /></button>
          </div> : editor()}
        </StaffPane>}
        {data.canManage && requestTools && <StaffPane id={requestsId} title="Staff invitations and requests" defer={false}>{requestTools}</StaffPane>}
        {accessTools && <StaffPane id="staff-booking-access" title="Booking & posting access">{accessTools}</StaffPane>}
        {data.canManage && data.canManagePublicTeam && <StaffPane id="staff-public-order" title="Public team order"><PublicTeamOrder data={data} onSaved={onSaved} /></StaffPane>}
        {data.canManageCustomerContacts && <StaffPane id="staff-customer-contacts" title="Customer contact access">
          <InlineForm
            label={__vt("Save customer contact settings")}
            disabled={data.customerContactsVisible === null}
            save={form => saveStaffCustomerContacts(data.salonId, checked(form, "customer_contacts_visible"))}
            onSaved={onSaved}
          >
            <Check name="customer_contacts_visible" label={__vt("Staff can view customer contact details")} checked={data.customerContactsVisible === true} />
            <p className="text-sm text-zinc-600"><WorkspaceText text="Show customer phone numbers, email addresses and contact links to staff. When off, schedules and pay remain available; customer lookup requires a full phone number." /></p>
            {data.customerContactsVisible === null && <p role="alert" className="text-sm text-red-700"><WorkspaceText text="Customer contact settings could not load. Please reload." /></p>}
          </InlineForm>
        </StaffPane>}
        {data.canManage && data.staff.map(staff => {
          const id = "staff-" + staff.id;
          const publicId = id + "-public";
          const accountId = id + "-account";
          const disableProfile = activePane(publicId) || activePane(accountId);
          const bookingSetup = data.setup.staff.some(member => member.id === staff.id);
          const invitations = data.requests.filter(request => request.staff_id === staff.id && request.direction === "salon_invite" && request.status === "pending");
          return (
            <StaffPane key={staff.id} id={id} title={memberName(staff)} member={staff} memberBookingReady={data.setup.readinessByStaffId[staff.id]?.ready} actions={data.canManage && (
              <details className="settings-row-menu">
                <summary aria-label={__vt("Staff profile actions")}>⋯</summary>
                <div><button type="button" className="staff-workspace-danger" onClick={event => {
                  event.currentTarget.closest("details")?.removeAttribute("open");
                  setDeleteTarget(staff);
                }}><WorkspaceText text="Delete staff profile" /></button></div>
              </details>
            )}>
              <div hidden={disableProfile} className="staff-workspace-profile">
                {created?.id === staff.id && created.needsBooking && !data.setup.readinessByStaffId[staff.id]?.ready && (
                  <p className="staff-workspace-read-only" role="status"><WorkspaceText text="Staff saved. Choose their services and booking hours to start accepting online appointments." /></p>
                )}
                {editor(staff, access => <aside className="staff-workspace-related">
                    <section>
                      <h4><WorkspaceText text="Public staff profile" /></h4>
                      <button type="button" className="staff-workspace-row" onClick={() => open?.(publicId)}><span><WorkspaceText text="Photo, bio & specialties" /></span><span className="staff-workspace-status" data-status={staff.public_profile_visible ? "ready" : "neutral"}><WorkspaceText text={staff.public_profile_visible ? "Public profile visible" : "Public profile hidden"} /></span><span aria-hidden="true">›</span></button>
                      {bookingSetup && <StaffBookingLink key={data.salonId + ":" + staff.id} salonId={data.salonId} staffId={staff.id} staffName={memberName(staff)} compact />}
                    </section>
                    {(bookingSetup || data.canManagePayroll || staff.payroll_setup_status === "missing") && <section>
                      <h4><WorkspaceText text="Booking & payroll" /></h4>
                      {bookingSetup && <>
                        <Link className="staff-workspace-row" href={salonSetupHref(data.salonId, "booking", "booking-hours", staff.id)}><span><WorkspaceText text="Working hours & time off" /></span><span aria-hidden="true">›</span></Link>
                        <Link className="staff-workspace-row" href={salonSetupHref(data.salonId, "booking", "staff-services-" + staff.id, staff.id)}><span><WorkspaceText text="Online services" /></span><span aria-hidden="true">›</span></Link>
                      </>}
                      {data.canManagePayroll ? <Link className="staff-workspace-row" href={"/settings?section=salon-" + encodeURIComponent(data.salonId) + "-payroll#staff-payroll-" + encodeURIComponent(staff.id)}>
                        <span><WorkspaceText text="Payroll settings" /></span>
                        {staff.payroll_setup_status === "missing" && <span className="staff-workspace-status" data-status="setup"><WorkspaceText text="Needs setup" /></span>}
                        <span aria-hidden="true">›</span>
                      </Link> : staff.payroll_setup_status === "missing" && <p className="text-sm text-zinc-600"><WorkspaceText text="Payroll setup is incomplete." /></p>}
                    </section>}
                    <section>
                      <h4><WorkspaceText text="Staff access" /></h4>
                      {access}
                      {connectionAction(staff)}
                      <button type="button" className="staff-workspace-row" onClick={() => open?.(accountId)}><span><WorkspaceText text="Account & POS passcode" /><small><WorkspaceText text={staffHasPersonalAccount(staff) ? "Connected account" : "No account is linked"} /></small></span><span aria-hidden="true">›</span></button>
                    </section>
                  </aside>)}
              </div>
              {data.canManage && <>
                <StaffPane id={publicId} title="Public staff profile" parentTitle={memberName(staff)}>
                  <div className="settings-team-public-profile"><StaffPublicProfileEditor expectedSalonId={data.salonId} staffId={staff.id} displayName={memberName(staff)} avatarUrl={staff.staff_profile_avatar_url} bio={staff.public_bio} jobTitle={staff.job_title} specialties={staff.specialties} mode="manage" showIdentityFields={false} showPasscodeControls={false} onSaved={onSaved} /></div>
                </StaffPane>
                <StaffPane id={accountId} title="Account & POS passcode" parentTitle={memberName(staff)}>
                  <StaffAccountSettings staff={staff} salonId={data.salonId} />
                  {invitations.filter(request => request.connection_method !== "link_code").map(request => requestLink(staff.id, { invite_request: request.id }, "Review staff invitation", request.id))}
                  {data.canManageLinkCodes && (!invitations.length || invitations.some(request => request.connection_method === "link_code")) && connectionAction(staff)}
                  {!data.canManageLinkCodes && staff.is_active && !staffHasPersonalAccount(staff) && !invitations.length && requestLink(staff.id, { invite: "1", invite_staff: staff.id }, "Invite staff")}
                  {requestError(staff.id)}
                  <details className="staff-workspace-disclosure">
                    <summary><WorkspaceText text="Reset POS passcode" /></summary>
                    <InlineForm save={form => resetDirectStaffPasscode(data.salonId, staff.id, form)} onSaved={onSaved} label={__vt("Reset passcode")}>
                      <Field name="passcode" label={__vt("New passcode (4–8 digits)")} type="password" required />
                    </InlineForm>
                  </details>
                </StaffPane>
              </>}
            </StaffPane>
          );
        })}
      </div>
      {data.canManageLinkCodes && linkCodeTarget && <StaffLinkCodeDialog target={linkCodeTarget} onClose={() => setLinkCodeTarget(null)} onEditContact={() => openStaffContact(linkCodeTarget.staffId)} onIssued={request => {
        const staffId = linkCodeTarget.staffId;
        setRecentCodes(previous => ({ ...previous, [staffId]: { ...request, expired: false } }));
        void onSaved().then(() => setRecentCodes(previous => {
          if (previous[staffId]?.id !== request.id) return previous;
          const next = { ...previous };
          delete next[staffId];
          return next;
        })).catch(() => { /* The dialog already has the authoritative result. */ });
      }} />}
      {deleteTarget && <Sheet title={__vt("Delete staff profile")} busy={deleteBusy} dirty={false} onClose={() => setDeleteTarget(null)}>
        <DeleteUnusedButton kind="staff" id={deleteTarget.id} name={deleteTarget.display_name} expectedSalonId={data.salonId} startConfirming onPendingChange={setDeleteBusy} onCancel={() => setDeleteTarget(null)} onDeleted={async () => {
          const id = "staff-" + deleteTarget.id;
          setDeleteTarget(null);
          navigation?.close(id);
          await onSaved();
        }} />
      </Sheet>}
    </div>
  );
}

function PublicTeamOrder({ data, onSaved }: { data: TeamData; onSaved: () => Promise<void> }) {
 const t=useWorkspaceTranslation();
 const snapshot = [...data.staff]
  .sort((a, b) => (a.profile_display_order ?? 0) - (b.profile_display_order ?? 0))
  .map(staff => ({ staffId: staff.id, order: staff.profile_display_order ?? 0 }));
 const [ids, setIds] = useState(() => snapshot.map(staff => staff.staffId));
 const [baseline, setBaseline] = useState(snapshot);
 const dirty = JSON.stringify(ids) !== JSON.stringify(baseline.map(staff => staff.staffId));
 const incoming = JSON.stringify(snapshot);
 const [seen, setSeen] = useState(incoming);
 const startingOrder = new Map(baseline.map(staff => [staff.staffId, staff.order]));
 const concurrentOrder = dirty && seen !== incoming && snapshot.some(staff => startingOrder.has(staff.staffId) && startingOrder.get(staff.staffId) !== staff.order);
 if (seen !== incoming && !concurrentOrder) {
  const currentIds = snapshot.map(staff => staff.staffId);
  setSeen(incoming);
  setBaseline(snapshot);
  setIds(dirty ? [...ids.filter(id => currentIds.includes(id)), ...currentIds.filter(id => !ids.includes(id))] : currentIds);
 }

  return <div className="settings-public-team-order">
    <InlineForm
      draftOnly changed={dirty} label={t("Save public team order")}
      onSaved={async () => {
        setSeen(incoming);
        setBaseline(ids.map((staffId, order) => ({staffId, order})));
        await onSaved();
      }}
      onCancel={() => { setSeen(incoming); setBaseline(snapshot); setIds(snapshot.map(staff => staff.staffId)); }}
      save={() => saveSettingsPublicTeamOrder(data.salonId, baseline, ids)}
    >
      <p className="text-sm text-zinc-600"><WorkspaceText text="Order on the salon website" /></p>
      {concurrentOrder && <p role="status" className="text-sm text-zinc-600"><WorkspaceText text="Someone changed the team order. Cancel to see the latest order before arranging it again." /></p>}
      <SettingsReorderList items={ids.flatMap(id => {
        const staff = data.staff.find(member => member.id === id);
        return staff ? [{ id, label: memberName(staff), detail: staff.public_profile_visible ? "Visible on the salon website" : "Hidden on the salon website" }] : [];
      })} arranging showMoveButtons onReorder={setIds} />
    </InlineForm>
  </div>;
}

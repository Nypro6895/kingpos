"use client";
import { SalonName } from "@/components/salon-member-badge";

import { CompactFilters } from "@/components/compact-filters";
import { useOverlayViewport } from "@/components/use-overlay-viewport";
import { ActionFeedback } from "@/components/action-feedback";
import { AdminIcon, type AdminIconName } from "../_components/admin-icon";
import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { useWorkspaceRecord, useWorkspaceNavigationGuard } from "@/lib/platform-admin/use-workspace-record";
import { useRouter, useSearchParams } from "next/navigation";
import type {
  BusinessWorkspace,
  BusinessRow,
  BusinessRecord,
  BusinessReview,
} from "@/types/admin-business-workspace";
import type { PlatformAdminPermission } from "@/types/platform-admin";
import { PLATFORM_ADMIN_PERMISSIONS as P } from "@/types/platform-admin";
import type { DashboardDetail } from "@/types/admin-dashboard";
import { DashboardDetailPanel } from "../dashboard/dashboard-detail";
import { DashboardActionForm } from "../dashboard/dashboard-action-form";
import {
  dashboardAccountAction,
  saveDashboardFollowupAction,
} from "../dashboard/account-actions";
import {
  updateAdminLocationProfileAction,
  createAdminNoteAction,
} from "../actions";
import {
  takeBusinessReviewAction,
  bulkBusinessFollowupAction,
  businessStatusAction,
} from "./workspace-actions";
import type { AdminActionResult } from "../_components/action-form";
import s from "./businesses.module.css";
const date = (v: string | null, short = false) =>
  v
    ? new Intl.DateTimeFormat("en-US", {
        dateStyle: short ? "short" : "medium",
        ...(!short ? { timeStyle: "short" as const } : {}),
        timeZone: "America/Chicago",
      }).format(new Date(v))
    : "—";
const address = (r: BusinessRow) =>
  [r.address_line1, r.address_line2, r.city, r.state, r.postal_code]
    .filter(Boolean)
    .join(", ");
const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0])
    .join("")
    .toUpperCase();
const verification = (value: string) =>
  ({
    approved: "Verified",
    waiting: "Under review",
    otp_pending: "Phone pending",
    none: "Not submitted",
    rejected: "Rejected",
    blocked: "Blocked",
    expired: "Expired",
  })[value] || value;
function Icon({ name }: { name: string }) {
  const aliases: Record<string, AdminIconName> = { store: "business", arrow: "next" };
  return <AdminIcon name={aliases[name] ?? name as AdminIconName} />;
}
function Hidden({ name, value }: { name: string; value: string | null }) {
  return <input type="hidden" name={name} value={value || ""} />;
}
function Badge({ value, label }: { value: string; label?: string }) {
  return (
    <span
      className={`${s.badge} ${["active", "claimed", "approved"].includes(value) ? s.green : ["pending", "waiting", "unclaimed", "otp_pending"].includes(value) ? s.amber : ["rejected", "blocked", "suspended", "deleted"].includes(value) ? s.red : s.gray}`}
    >
      {label || value}
    </span>
  );
}
function BusinessMenu({ name, children }: { name: string; children: ReactNode }) {
  const menu = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    const node = menu.current;
    if (!open || !node) return;
    const panel = node.querySelector("div");
    if (!panel) return;
    function place() {
      if (!node?.open || !panel) return;
      const rect = node.getBoundingClientRect();
      const above = rect.top - (document.querySelector(".admin-topbar")?.getBoundingClientRect().bottom ?? 0) - 8;
      const below = window.innerHeight - rect.bottom - 8;
      const up = below < panel.scrollHeight + 2 && above > below;
      node.dataset.side = up ? "above" : "below";
      panel.style.maxHeight = Math.max(44, up ? above : below) + "px";
    }
    const outside = (event: Event) => {
      if (event.target instanceof Node && !node.contains(event.target)) node.open = false;
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !node.open) return;
      event.preventDefault();
      event.stopPropagation();
      node.open = false;
      node.querySelector("summary")?.focus();
    };
    place();
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape, true);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      delete node.dataset.side;
      panel.style.removeProperty("max-height");
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape, true);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open]);
  return <details className={s.rowMenu} ref={menu} name="business-actions" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary aria-label={`More actions for ${name}`} title="More actions"><Icon name="more" /></summary>
    <div onClick={event => {
      if ((event.target as HTMLElement).closest("button") && menu.current) menu.current.open = false;
    }}>{children}</div>
  </details>;
}
export function BusinessesWorkspace({
  data,
  permissions,
  actorId,
}: {
  data: BusinessWorkspace;
  permissions: PlatformAdminPermission[];
  actorId: string;
}) {
  const router = useRouter(),
    params = useSearchParams();
  const [pending, startTransition] = useTransition();
  const [selected, setSelected] = useState<string | null>(
    () => params.get("business") || null,
  );
  const [version, setVersion] = useState(0);
  const [mode, setMode] = useState("overview");
  const [review, setReview] = useState<BusinessReview | null>(null);
  const { data: record, error: recordError } = useWorkspaceRecord<BusinessRecord>(
    selected ? `/admin/locations/workspace?id=${encodeURIComponent(selected)}` : null, version,
    value => value.id === selected && value.business?.id === selected,
    "Unable to load this business. Please retry.",
  );
  const { data: reviewData, error: reviewError } = useWorkspaceRecord<DashboardDetail>(
    review ? `/admin/dashboard/detail?kind=${review.kind}&id=${encodeURIComponent(review.request_id)}` : null, version,
    value => Boolean(review && value.kind === review.kind && "request" in value && value.request?.id === review.request_id),
    "Unable to load this review. Please retry.",
  );
  const error = recordError || reviewError;
  const [checked, setChecked] = useState<string[]>([]);
  const visibleChecked = checked.filter((id) =>
    data.items.some((b) => b.id === id),
  );
  const drawerRef = useRef<HTMLElement>(null),
    lastFocus = useRef<HTMLElement | null>(null);
  const [notice, setNotice] = useState("");
  const [mobile, setMobile] = useState(false);
  const advanced = Boolean(params.get("ownership") || params.get("city") || (params.get("sort") && params.get("sort") !== "created_desc"));
  const filtered = advanced || params.has("q") || (params.get("status") ?? "active") !== "active" || (params.get("tab") || "all") !== "all";
  useEffect(() => {
    const media = window.matchMedia("(max-width: 1099px)");
    const update = () => setMobile(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  useOverlayViewport(drawerRef, Boolean(selected) && mobile);
  const can = (p: PlatformAdminPermission) => permissions.includes(p);
  const discard = useCallback(() => {
    const panel = drawerRef.current;
    if (panel?.querySelector('form[aria-busy="true"]')) return false;
    return !panel?.querySelector('[data-admin-draft="true"]') || window.confirm("Discard unsaved changes in this business?");
  }, []);
  const close = useCallback(() => {
    if (!discard()) return;
    setSelected(null);
    setReview(null);
    const next = new URL(window.location.href);
    next.searchParams.delete("business");
    window.history.replaceState(null, "", next.href);
    lastFocus.current?.focus();
  }, [discard]);
  function changeMode(next: string) {
    if ((!review && next === mode) || !discard()) return;
    setMode(next);
    setReview(null);
    drawerRef.current?.scrollTo(0, 0);
  }
  function retry() {
    if (discard()) setVersion(v => v + 1);
  }
  useWorkspaceNavigationGuard(drawerRef, Boolean(selected), discard);
  function query(changes: Record<string, string>) {
    if (!discard()) return;
    setNotice("");
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(changes)) {
      if (v || k === "status") next.set(k, v);
      else next.delete(k);
    }
    if (!("page" in changes)) next.delete("page");
    next.delete("business");
    setSelected(null);
    setReview(null);
    setChecked([]);
    startTransition(() =>
      router.push(`/admin/locations?${next}`, { scroll: false }),
    );
  }
  function open(id: string, nextMode = "overview", task: BusinessReview | null = null) {
    if (!discard()) return;
    setNotice("");
    const opener = document.activeElement as HTMLElement;
    lastFocus.current = opener?.closest("details")?.querySelector("summary") ?? opener;
    setSelected(id);
    setVersion((v) => v + 1);
    setMode(nextMode);
    setReview(task);
    drawerRef.current?.scrollTo(0, 0);
    const next = new URLSearchParams(params.toString());
    next.set("business", id);
    window.history.replaceState(null, "", `?${next}`);
  }
  function complete(result: AdminActionResult) {
    setNotice(result.message);
    if (result.ok) {
      setVersion((v) => v + 1);
      router.refresh();
    }
  }
  useEffect(() => {
    if (!selected) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        e.preventDefault();
        close();
      }
      if (e.key === "Tab" && window.innerWidth < 1100 && drawerRef.current) {
        const controls = Array.from(
          drawerRef.current.querySelectorAll<HTMLElement>(
            "button:not(:disabled),a[href],input:not(:disabled):not([type=hidden]),textarea:not(:disabled),select:not(:disabled),summary",
          ),
        );
        const first = controls[0],
          last = controls.at(-1);
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
      }
    };
    document.addEventListener("keydown", onKey);
    if (mobile)
      drawerRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
    return () => document.removeEventListener("keydown", onKey);
  }, [selected, mobile, close]);
  const row = record?.id === selected ? record.business : null;
  const tabs = [
    ["all", "Directory"],
    ["new", "New today"],
    ["unclaimed", "Unclaimed"],
    ["review", "Needs review"],
    ["followup", "Follow-up"],
  ] as const;
  return (
    <div className={`business-workspace ${s.workspace}`} aria-busy={pending}
      onSubmitCapture={event => {
        const form = event.target as HTMLFormElement;
        if (form.classList.contains(s.filters)) return;
        const otherDraft = Array.from(drawerRef.current?.querySelectorAll('form[data-admin-draft="true"]') ?? [])
          .some(other => other !== form);
        if (otherDraft && !discard()) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}>
      <header className={s.heading}>
        <div>
          <h1>Businesses</h1>
          <p>
            {data.counts.all.toLocaleString()} total · {data.counts.active.toLocaleString()} active
          </p>
        </div>
        <button
          onClick={() => {
            if (!discard()) return;
            setVersion((v) => v + 1);
            router.refresh();
          }}
        >
          <Icon name="refresh" /> Refresh
        </button>
      </header>
      {notice && (
        <p className={s.notice} role="status">
          {notice}
          <button
            aria-label="Dismiss notification"
            onClick={() => setNotice("")}
          >
            ×
          </button>
        </p>
      )}
      <div className={`${s.layout} ${selected ? s.withDrawer : ""}`}>
        <div className={s.main} inert={Boolean(selected) && mobile}>
          <div className={s.overview}>
            <nav className={s.tabs} aria-label="Business views">
              {tabs.map(([key, label]) => (
                <button
                  key={key}
                  aria-current={
                    (params.get("tab") || "all") === key ? "page" : undefined
                  }
                  onClick={() => query({ tab: key })}
                >
                  {label}
                  {!advanced && !params.get("q") && params.get("status") === "" && <span>{data.counts[key]}</span>}
                </button>
              ))}
            </nav>
          </div>
          <section className={s.panel} aria-label="Business directory">
            <form
              className={s.filters}
              onSubmit={(e) => {
                e.preventDefault();
                const fields = new FormData(e.currentTarget);
                query({
                  q: String(fields.get("q") || ""),
                  ownership: String(fields.get("ownership") || ""),
                  city: String(fields.get("city") || ""),
                  sort: String(fields.get("sort") || ""),
                });
              }}
            >
              <label className={s.search}>
                <Icon name="search" />
                <input
                  key={params.get("q")}
                  name="q"
                  maxLength={100}
                  defaultValue={params.get("q") || ""}
                  aria-label="Search businesses"
                  placeholder="Find a business" title="Search by business, owner, phone or address"
                />
                <button type="submit" disabled={pending} aria-busy={pending}><ActionFeedback pending={pending} pendingLabel="Searching…">Search</ActionFeedback></button>
              </label>
              <select
                  aria-label="Status"
                  value={params.get("status") ?? "active"}
                  onChange={(e) => query({ status: e.target.value })}
                >
                  <option value="">All statuses</option>
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              <CompactFilters label="Business filters" active={advanced}>
               <div className={s.selects} key={params.toString()}>
                <label>Ownership<select name="ownership" aria-label="Ownership"
                  defaultValue={params.get("ownership") || ""}
                >
                  <option value="">Ownership: All</option>
                  <option value="claimed">Claimed</option>
                  <option value="unclaimed">Unclaimed</option>
                  <option value="pending">Claim pending</option>
                </select></label>
                <label>City<select name="city" aria-label="City"
                  defaultValue={params.get("city") || ""}
                >
                  <option value="">City: All</option>
                  {data.cities.map((city) => (
                    <option key={city}>{city}</option>
                  ))}
                </select></label>
                <label>Sort by<select name="sort" aria-label="Sort businesses"
                  defaultValue={params.get("sort") || "created_desc"}
                >
                  <option value="created_desc">Newest first</option>
                  <option value="name_asc">Name A–Z</option>
                  <option value="updated_desc">Recently updated</option>
                </select></label>
                <button type="submit" className={s.primary} disabled={pending}>Apply filters</button>
               </div>
              </CompactFilters>
            </form>
            {filtered && <div className={s.results}>
              <span>{[data.total.toLocaleString() + (data.total === 1 ? " match" : " matches"), params.get("q") && `“${params.get("q")}”`, params.get("status") === "" ? "All statuses" : params.get("status") === "inactive" ? "Inactive" : "Active", params.get("city"), params.get("ownership")].filter(Boolean).join(" · ")}</span>
              <Link href="/admin/locations">Reset filters</Link>
            </div>}
            <div className={s.tableWrap}>
              <table aria-label="Businesses">
                <thead>
                  <tr>
                    {can(P.locationsUpdateStatus) && (
                      <th>
                        <label className={s.checkTarget}><input
                          type="checkbox"
                          aria-label="Select all businesses on this page"
                          disabled={!data.items.length}
                          checked={
                            data.items.length > 0 &&
                            visibleChecked.length === data.items.length
                          }
                          onChange={(e) =>
                            setChecked(
                              e.target.checked
                                ? data.items.map((b) => b.id)
                                : [],
                            )
                          }
                        /><span>Select page</span></label>
                        {!filtered && <span className={s.cardCount}>{data.total.toLocaleString("en-US")} {data.total===1?"business":"businesses"}</span>}
                      </th>
                    )}
                    <th>Business</th>
                    <th>Owner</th>
                    <th>Ownership / Verification</th>
                    <th>Status</th>
                    <th>Created</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((b) => (
                    <tr
                      key={b.id}
                      className={selected === b.id ? s.selected : ""}
                    >
                      <>
                        {can(P.locationsUpdateStatus) && (
                          <td className={s.selectCell}>
                            <label className={s.checkTarget}><input
                              type="checkbox"
                              aria-label={`Select ${b.name}`}
                              checked={visibleChecked.includes(b.id)}
                              onChange={(e) =>
                                setChecked(
                                  e.target.checked
                                    ? [...visibleChecked, b.id]
                                    : visibleChecked.filter(
                                        (id) => id !== b.id,
                                      ),
                                )
                              }
                            /></label>
                          </td>
                        )}
                      </>
                      <td className={s.nameCell}>
                        <button
                          className={s.businessName}
                          onClick={() => open(b.id)}
                        >
                          <span className={s.avatar}>
                            <Icon name="store" />
                          </span>
                          <span>
                            <strong><SalonName name={b.name} salonId={b.id}/></strong>
                            <small>
                              {address(b) || "Address not provided"}
                            </small>
                          </span>
                        </button>
                      </td>
                      <td className={s.ownerCell}>
                        {b.owners.length ? (
                          b.owners.map((owner) => {
                            const details = <>
                              <span className={s.ownerName}>{owner.name}</span>
                              <small>{owner.contact || "Contact restricted or unavailable"}</small>
                            </>;
                            return can(P.usersRead) ? (
                              <Link className={s.ownerInfo} key={owner.id} aria-label={owner.name} href={`/admin/users/${owner.id}`}>{details}</Link>
                            ) : <div className={s.ownerInfo} key={owner.id}>{details}</div>;
                          })
                        ) : (
                          <small>
                            {can(P.usersRead)
                              ? "No linked owner"
                              : "Restricted by your role"}
                          </small>
                        )}
                      </td>
                      <td className={s.verificationCell}>
                        <div className={s.badges}>
                          <Badge
                            value={b.ownership}
                            label={
                              b.ownership === "pending"
                                ? "Claim pending"
                                : b.ownership
                            }
                          />
                          <Badge
                            value={b.verification}
                            label={verification(b.verification)}
                          />
                        </div>
                      </td>
                      <td className={s.statusCell}>
                        <Badge value={b.status} />
                      </td>
                      <td className={s.dateCell}>
                        <small><span>Created</span> {date(b.created_at, true)}</small>
                      </td>
                      <td className={s.actionCell}>
                        <div className={s.icons}>
                          <button aria-label={`Details of ${b.name}`} onClick={() => open(b.id)}>View</button>
                          {can(P.locationsUpdate) && (
                            <button aria-label={`Edit ${b.name}`} onClick={() => open(b.id, "edit")}>Edit</button>
                          )}
                          {(can(P.locationsUpdateStatus) || can(P.auditRead)) && (
                            <BusinessMenu name={b.name}>
                              {can(P.locationsUpdateStatus) && (
                                <button aria-label={`Follow up ${b.name}`} aria-pressed={b.marked} onClick={() => open(b.id, "followup")}>
                                  <Icon name="flag" />{b.marked ? "Edit follow-up" : "Add follow-up"}
                                </button>
                              )}
                              {can(P.auditRead) && (
                                <button aria-label={`Activity of ${b.name}`} onClick={() => open(b.id, "activity")}>
                                  <Icon name="history" />Activity history
                                </button>
                              )}
                              {can(P.locationsUpdateStatus) && (
                                <button aria-label={`${b.status === "active" ? "Disable" : "Restore"} ${b.name}`}
                                  className={b.status === "active" ? s.disableAction : undefined}
                                  onClick={() => open(b.id, "status")}>
                                  <Icon name="lock" />{b.status === "active" ? "Disable business" : "Restore business"}
                                </button>
                              )}
                            </BusinessMenu>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!data.items.length && <div className={s.empty}>No businesses match these filters.
                {(params.get("status") ?? "active") && <button type="button" className={s.textButton} onClick={() => query({ status: "" })}>Search all statuses</button>}
              </div>}
            </div>
            {visibleChecked.length > 0 && (
              <DashboardActionForm
                className={s.bulkForm}
                action={bulkBusinessFollowupAction}
                onComplete={(r) => {
                  complete(r);
                  if (r.ok) setChecked([]);
                }}
                confirmMessage={`Mark ${visibleChecked.length} businesses for follow-up?`}
              >
                {visibleChecked.map((id) => (
                  <Hidden key={id} name="ids" value={id} />
                ))}
                <strong>{visibleChecked.length} selected</strong>
                <input
                  name="reason"
                  required
                  minLength={3}
                  maxLength={1000}
                  placeholder="Follow-up reason"
                  aria-label="Bulk follow-up reason"
                />
                <button type="submit" className={s.primary}>
                  Mark for follow-up
                </button>
                <button type="button" onClick={() => setChecked([])}>
                  Clear
                </button>
              </DashboardActionForm>
            )}
            <footer className={s.pagination}>
              <span>
                {data.total
                  ? `${(data.page - 1) * 25 + 1}–${Math.min(data.page * 25, data.total)}`
                  : "0"}{" "}
                of {data.total} businesses
              </span>
              <div>
                <button
                  disabled={data.page <= 1 || pending}
                  onClick={() => query({ page: String(data.page - 1) })}
                >
                  ← Previous
                </button>
                <span>Page {data.page}</span>
                <button
                  disabled={data.page * 25 >= data.total || pending}
                  onClick={() => query({ page: String(data.page + 1) })}
                >
                  Next →
                </button>
              </div>
            </footer>
          </section>
          <section className={s.panel}>
            <div className={s.sectionHeading}>
              <h2>
                Needs review{" "}
                <span>{data.review_total + data.missing_contact_total}</span>
              </h2>
              <button onClick={() => query({ tab: "review" })}>
                View all →
              </button>
            </div>
            {data.reviews.length ? (
              data.reviews.map((task) => (
                <div className={s.queueRow} key={task.request_id}>
                  <span className={s.taskIcon}>
                    <Icon name="flag" />
                  </span>
                  <div>
                    <button
                      className={s.textButton}
                      onClick={() => open(task.location_id)}
                    >
                      <strong><SalonName name={task.name} salonId={task.location_id}/></strong>
                    </button>
                    <small>
                      {task.label} · {date(task.created_at, true)}
                      {task.assignee ? ` · Assigned to ${task.assignee}` : ""}
                    </small>
                  </div>
                  {can(P.locationsUpdateStatus) &&
                    (!task.assigned_user_id ||
                      task.assigned_user_id === actorId) && (
                      <DashboardActionForm
                        className={s.inlineForm}
                        action={takeBusinessReviewAction}
                        onComplete={complete}
                      >
                        <Hidden name="kind" value={task.kind} />
                        <Hidden name="request_id" value={task.request_id} />
                        <button
                          type="submit"
                          disabled={task.assigned_user_id === actorId}
                        >
                          {task.assigned_user_id === actorId ? "Taken" : "Take"}
                        </button>
                      </DashboardActionForm>
                    )}
                  {can(P.dashboardRead) ? (
                    <button
                      className={s.primary}
                      onClick={() => open(task.location_id, "overview", task)}
                    >
                      Review
                    </button>
                  ) : (
                    <Link
                      href={`/admin/${task.kind === "claims" ? "claims" : "verification"}?q=${encodeURIComponent(task.name)}`}
                    >
                      Review →
                    </Link>
                  )}
                </div>
              ))
            ) : data.missing_contact_total === 0 ? (
              <p className={s.empty}>No requests waiting for review.</p>
            ) : null}
            {data.missing_contacts
              .slice(0, Math.max(0, 3 - data.reviews.length))
              .map((b) => (
                <div className={s.queueRow} key={b.id}>
                  <span className={s.taskIcon}>
                    <Icon name="flag" />
                  </span>
                  <div>
                    <strong><SalonName name={b.name} salonId={b.id}/></strong>
                    <small>
                      Missing contact information · {b.assignee || "Unassigned"}
                    </small>
                  </div>
                  {can(P.locationsUpdateStatus) && !b.marked && (
                    <DashboardActionForm
                      className={s.inlineForm}
                      action={saveDashboardFollowupAction}
                      onComplete={complete}
                    >
                      <Hidden name="kind" value="location" />
                      <Hidden name="target_id" value={b.id} />
                      <Hidden
                        name="reason"
                        value="Review missing business contact information"
                      />
                      <Hidden name="assigned_user_id" value={actorId} />
                      <button type="submit">Take</button>
                    </DashboardActionForm>
                  )}
                  <button
                    className={s.primary}
                    onClick={() => open(b.id, can(P.locationsUpdate) ? "edit" : "overview")}
                  >
                    Review
                  </button>
                </div>
              ))}
          </section>
          <section className={s.panel}>
            <div className={s.sectionHeading}>
              <h2>
                Follow-up today <span>{data.followup_due_total}</span>
              </h2>
              <button onClick={() => query({ tab: "followup" })}>
                View all →
              </button>
            </div>
            {data.followups.length ? (
              data.followups.map((b) => (
                <div className={s.queueRow} key={b.id}>
                  <span className={s.taskIcon}>
                    <Icon name="flag" />
                  </span>
                  <div>
                    <strong><SalonName name={b.name} salonId={b.id}/></strong>
                    <small>{b.followup_reason}</small>
                    <small>
                      {b.assignee || "Unassigned"} ·{" "}
                      {b.due_at ? `Due ${date(b.due_at)}` : "No due date"}
                      {b.due_at && b.overdue ? " · Overdue" : ""}
                    </small>
                  </div>
                  <button onClick={() => open(b.id, "followup")}>
                    Review →
                  </button>
                </div>
              ))
            ) : (
              <p className={s.empty}>No follow-ups due today.</p>
            )}
          </section>
          <section className={`${s.panel} ${s.quick}`}>
            <strong>Quick actions</strong>
            {can(P.reportsCreate) && (
              <Link href="/admin/reports?compose=1#create-case">Create case</Link>
            )}
            {can(P.usersRead) && <Link href="/admin/users">Find owner</Link>}
            {selected && (
              <Link href={`/explore/salons/${selected}`} target="_blank">
                Open public profile ↗
              </Link>
            )}
            {can(P.usersRead) && <Link href="/admin/attention?kind=location">Attention list →</Link>}
          </section>
        </div>
        {selected && mobile && <button type="button" tabIndex={-1} aria-label="Dismiss business details" className={s.backdrop} onClick={close} />}
        {selected && (
          <aside
            ref={drawerRef}
            role={mobile ? "dialog" : undefined}
            aria-modal={mobile || undefined}
            className={s.drawer}
            aria-label="Business details"
            onChangeCapture={event => {
              const form = (event.target as HTMLElement).closest("form");
              if (form && !form.hasAttribute("data-admin-draft")) form.dataset.adminDraft = "true";
            }}
          >
            <div className={s.drawerHeader}>
              <div className={s.avatar}>
                {row ? initials(row.name) : <Icon name="store" />}
              </div>
              <div>
                <h2>{row?.name || "Business details"}</h2>
                {row && <Badge value={row.status} />}
              </div>
              <button aria-label="Close business details" onClick={close}>
                <Icon name="close" />
              </button>
            </div>
            {error && (
              <div role="alert" className={s.error}>
                {error}
                <button onClick={retry}>Retry</button>
              </div>
            )}
            {!row && !error && (
              <p role="status" className={s.empty}>
                Loading business details…
              </p>
            )}
            {row && record && (
              <>
                <div className={s.identity}>
                  <div className={s.profileTools}>
                    <Link href={record.href}>Open full profile ↗</Link>
                    <Link href={`${record.href}#listing-review`}>Listing & reports →</Link>
                    {!review && mode === "overview" && can(P.locationsUpdate) && (
                      <button className={s.textButton} onClick={() => changeMode("edit")}>Edit information</button>
                    )}
                  </div>
                  {!review && mode === "overview" && <dl>
                    <dt>Address</dt>
                    <dd>{address(row) || "Not provided"}</dd>
                    <dt>Phone</dt>
                    <dd>{row.phone || "Not provided"}</dd>
                    <dt>Owner</dt>
                    <dd>
                      {row.owners.length && can(P.usersRead)
                        ? row.owners.map((o) => (
                            <Link key={o.id} href={`/admin/users/${o.id}`}>
                              {o.name}{" "}
                            </Link>
                          ))
                        : can(P.usersRead)
                          ? "No linked owner"
                          : "Restricted by your role"}
                    </dd>
                    <dt>Created by</dt>
                    <dd>
                      {row.creator && can(P.usersRead) ? (
                        <Link href={`/admin/users/${row.creator.id}`}>
                          {row.creator.name}
                        </Link>
                      ) : (
                        "Not recorded or restricted"
                      )}
                    </dd>
                    <dt>Created</dt>
                    <dd>{date(row.created_at)}</dd>
                    <dt>Last updated</dt>
                    <dd>{date(row.updated_at)}</dd>
                  </dl>}
                </div>
                <nav
                  className={s.detailTabs}
                  aria-label="Business details tabs"
                >
                  {["overview", "activity", "notes"]
                    .filter(
                      (t) =>
                        t === "overview" ||
                        can(t === "activity" ? P.auditRead : P.notesRead) ||
                        (t === "notes" && can(P.notesCreate)),
                    )
                    .map((t) => (
                      <button
                        key={t}
                        aria-current={!review && mode === t ? "page" : undefined}
                        onClick={() => {
                          changeMode(t);
                        }}
                      >
                        {t}
                      </button>
                    ))}
                </nav>
                <div key={mode} className={s.drawerBody}>
                  {record.errors.map((e) => (
                    <p key={e} className={s.error} role="alert">
                      {e}
                    </p>
                  ))}
                  {record.errors.length > 0 && <button className={s.textButton} onClick={retry}>Retry sections</button>}
                  {review ? (
                    <>
                      {reviewData ? (
                        <DashboardDetailPanel
                          data={reviewData}
                          item={{
                            id: review.request_id,
                            kind: review.kind,
                            title: review.name,
                            reference: review.label,
                            preview: "",
                            status: "waiting",
                            priority: "normal",
                            createdAt: review.created_at,
                            assignedUserId: review.assigned_user_id,
                            assignee: review.assignee,
                            href: `/admin/${review.kind === "claims" ? "claims" : "verification"}`,
                          }}
                          onComplete={complete}
                        />
                      ) : (
                        !error && <p>Loading review…</p>
                      )}
                      <button onClick={() => changeMode("overview")}>
                        Back to business
                      </button>
                    </>
                  ) : (
                    <>
                      {mode === "edit" && can(P.locationsUpdate) && (
                        <section>
                          <div className={s.sectionHeading}>
                            <h3>Edit business</h3>
                            <button onClick={() => changeMode("overview")}>Cancel</button>
                          </div>
                            <DashboardActionForm
                              key={row.updated_at}
                              className={s.form}
                              action={updateAdminLocationProfileAction}
                              onComplete={complete}
                            >
                              <Hidden name="location_id" value={row.id} />
                              {(
                                [
                                  "name",
                                  "phone",
                                  "address_line1",
                                  "address_line2",
                                  "city",
                                  "state",
                                  "postal_code",
                                  "country",
                                ] as const
                              ).map((field) => (
                                <label key={field}>
                                  {field.replaceAll("_", " ")}
                                  <input
                                    name={field}
                                    defaultValue={row[field] || ""}
                                    required={
                                      field === "name" || field === "country"
                                    }
                                    maxLength={field === "country" ? 2 : 200}
                                  />
                                </label>
                              ))}
                              <label>
                                Reason for change
                                <textarea
                                  name="reason"
                                  required
                                  minLength={3}
                                  maxLength={1000}
                                />
                              </label>
                              <button className={s.primary} type="submit">
                                Save information
                              </button>
                            </DashboardActionForm>
                        </section>
                      )}
                      {mode === "overview" && (
                        <section>
                          <h3>Ownership & verification</h3>
                          <div className={s.badges}>
                            <Badge value={row.ownership} />
                            <Badge
                              value={row.verification}
                              label={verification(row.verification)}
                            />
                          </div>
                          <p>
                            Ownership requests and identity verification are
                            reviewed separately.
                          </p>
                          <div className={s.links}>
                            <Link
                              href={`/admin/claims?q=${encodeURIComponent(row.name)}&status=all`}
                            >
                              Ownership history →
                            </Link>
                            <Link
                              href={`/admin/verification?q=${encodeURIComponent(row.name)}&status=all`}
                            >
                              Verification history →
                            </Link>
                            {row.account_id && can(P.businessesRead) && (
                              <Link
                                href={`/admin/businesses/${row.account_id}`}
                              >
                                Manage shared access →
                              </Link>
                            )}
                          </div>
                        </section>
                      )}
                      {(mode === "overview" || mode === "followup") && (
                        <section>
                          <div className={s.sectionHeading}>
                            <h3>Follow-up</h3>
                            {mode === "overview" && can(P.locationsUpdateStatus) && (
                              <button onClick={() => changeMode("followup")}>{record.followup ? "Edit follow-up" : "Add follow-up"}</button>
                            )}
                          </div>
                          {mode === "followup" && can(P.locationsUpdateStatus) &&
                          !record.errors.some((e) =>
                            e.startsWith("Follow-up"),
                          ) ? (
                            <DashboardActionForm
                              key={record.followup?.updated_at || row.id}
                              className={s.form}
                              action={saveDashboardFollowupAction}
                              onComplete={complete}
                            >
                              <Hidden name="kind" value="location" />
                              <Hidden name="target_id" value={row.id} />
                              <Hidden
                                name="expected_updated_at"
                                value={record.followup?.updated_at || null}
                              />
                              <label>
                                Reason
                                <textarea
                                  name="reason"
                                  required
                                  minLength={3}
                                  maxLength={1000}
                                  defaultValue={record.followup?.reason || ""}
                                  placeholder="What needs checking?"
                                />
                              </label>
                              <div className={s.formGrid}>
                                <label>
                                  Assigned to
                                  <select
                                    name="assigned_user_id"
                                    defaultValue={
                                      record.followup?.assigned_user_id || ""
                                    }
                                  >
                                    <option value="">Unassigned</option>
                                    {record.assignees.map((a) => (
                                      <option key={a.id} value={a.id}>
                                        {a.name}
                                      </option>
                                    ))}
                                    {record.followup?.assigned_user_id &&
                                      !record.assignees.some(
                                        (a) =>
                                          a.id ===
                                          record.followup?.assigned_user_id,
                                      ) && (
                                        <option
                                          value={
                                            record.followup.assigned_user_id
                                          }
                                        >
                                          {record.followup.assignee ||
                                            "Current assignee"}
                                        </option>
                                      )}
                                  </select>
                                </label>
                                <label>
                                  Due date (your local time)
                                  <input
                                    name="due_at"
                                    type="datetime-local"
                                    defaultValue={
                                      record.followup?.due_at
                                        ? new Date(
                                            Date.parse(record.followup.due_at) -
                                              new Date(
                                                record.followup.due_at,
                                              ).getTimezoneOffset() *
                                                60000,
                                          )
                                            .toISOString()
                                            .slice(0, 16)
                                        : ""
                                    }
                                  />
                                </label>
                              </div>
                              <button type="submit" className={s.primary}>
                                Save follow-up
                              </button>
                            </DashboardActionForm>
                          ) : (
                            <p>
                              {record.followup
                                ? [record.followup.reason, record.followup.assignee || "Unassigned", record.followup.due_at && date(record.followup.due_at)].filter(Boolean).join(" · ")
                                : "No follow-up scheduled."}
                            </p>
                          )}
                          {mode === "followup" && record.followup && can(P.locationsUpdateStatus) && (
                            <DashboardActionForm
                              className={s.form}
                              action={dashboardAccountAction}
                              confirmMessage="Mark this follow-up as reviewed and remove it from the attention list?"
                              onComplete={complete}
                            >
                              <Hidden name="kind" value="location" />
                              <Hidden name="target_id" value={row.id} />
                              <Hidden name="operation" value="unmark" />
                              <label>
                                Review outcome
                                <textarea
                                  name="reason"
                                  required
                                  minLength={3}
                                  maxLength={1000}
                                />
                              </label>
                              <button type="submit">Mark reviewed ✓</button>
                            </DashboardActionForm>
                          )}
                        </section>
                      )}
                      {mode === "status" && can(P.locationsUpdateStatus) && (
                        <section>
                          <h3>
                            {row.status === "active" ? "Disable" : "Restore"}{" "}
                            business
                          </h3>
                          <p>
                            This changes this business’s activity status. The
                            owner’s account is managed separately.
                          </p>
                          <DashboardActionForm
                            className={s.form}
                            action={businessStatusAction}
                            confirmMessage={`${row.status === "active" ? "Disable" : "Restore"} ${row.name}?`}
                            onComplete={complete}
                          >
                            <Hidden name="kind" value="location" />
                            <Hidden name="target_id" value={row.id} />
                            <Hidden
                              name="status"
                              value={
                                row.status === "active" ? "inactive" : "active"
                              }
                            />
                            <Hidden name="expected_status" value={row.status} />
                            <label>
                              Reason
                              <textarea
                                name="reason"
                                required
                                minLength={3}
                                maxLength={1000}
                              />
                            </label>
                            <button className={s.primary} type="submit">
                              {row.status === "active" ? "Disable" : "Restore"}{" "}
                              business
                            </button>
                          </DashboardActionForm>
                        </section>
                      )}
                      {(mode === "overview" || mode === "activity") &&
                        can(P.auditRead) && (
                          <section>
                            <div className={s.sectionHeading}>
                              <h3>Recent activity</h3>
                              <Link href={`/admin/audit?targetId=${row.id}`}>
                                View all →
                              </Link>
                            </div>
                            {record.activity
                              .slice(0, mode === "overview" ? 3 : 20)
                              .map((a) => (
                                <article className={s.activity} key={a.id}>
                                  <strong>{a.title}</strong>
                                  <small>
                                    {a.actor} · {date(a.createdAt)}
                                  </small>
                                  {a.reason && <p>{a.reason}</p>}
                                </article>
                              ))}
                            {!record.activity.length && (
                              <p>No recorded activity.</p>
                            )}
                          </section>
                        )}
                      {(mode === "overview" || mode === "notes") &&
                        (can(P.notesRead) || can(P.notesCreate)) && (
                          <section>
                            <h3>Internal notes</h3>
                            {can(P.notesRead) &&
                              record.notes
                                .slice(0, mode === "overview" ? 2 : 20)
                                .map((n) => (
                                  <article className={s.activity} key={n.id}>
                                    <p>{n.body}</p>
                                    <small>
                                      {n.author?.display_name || "Admin"} ·{" "}
                                      {date(n.created_at)}
                                    </small>
                                  </article>
                                ))}
                            {mode === "overview" && can(P.notesCreate) && (
                              <button className={s.textButton} onClick={() => changeMode("notes")}>Add note</button>
                            )}
                            {mode === "notes" && can(P.notesCreate) && (
                              <DashboardActionForm
                                className={s.form}
                                action={createAdminNoteAction}
                                onComplete={complete}
                                resetOnSuccess
                              >
                                <Hidden name="target_type" value="location" />
                                <Hidden name="target_id" value={row.id} />
                                <Hidden
                                  name="return_path"
                                  value="/admin/locations"
                                />
                                <label>
                                  Add note
                                  <textarea
                                    name="body"
                                    required
                                    maxLength={5000}
                                    placeholder="Add context for your team…"
                                  />
                                </label>
                                <button type="submit">Add note</button>
                              </DashboardActionForm>
                            )}
                          </section>
                        )}
                    </>
                  )}
                </div>
                {!review && can(P.locationsUpdateStatus) && (
                  <footer className={s.drawerFooter}>
                    {mode !== "overview" && mode !== "followup" && (
                      <button onClick={() => changeMode("followup")}><Icon name="flag" />Follow-up</button>
                    )}
                    {mode !== "status" && (
                      <button onClick={() => changeMode("status")}><Icon name="lock" />
                        {row.status === "active" ? "Disable" : "Restore"} business
                      </button>
                    )}
                  </footer>
                )}
              </>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}

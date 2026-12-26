import { AdminRefresh, AdminResetFilters, AdminSearchContainer } from "./workspace-controls";
import { LogoutButton } from "@/app/account/logout-button";
import { DashboardIcon } from "../dashboard/dashboard-icons";
import { CompactFilters } from "@/components/compact-filters";

import { FeedbackSearchForm, SearchSubmitButton } from "@/components/feedback-search-form";
import { SubmitButton as PendingSubmitButton } from "@/components/submit-button";
import Link from "next/link";
import { useId, type ReactNode } from "react";
import { AdminNavigation } from "./admin-navigation";
import { AdminTopbar } from "./admin-topbar";
import { PLATFORM_ADMIN_PERMISSIONS } from "@/lib/platform-admin/permissions";
import type {
  PlatformAdminContext,
  PlatformAdminPermission,
} from "@/types/platform-admin";

type AdminShellProps = {
  children: ReactNode;
  context: PlatformAdminContext;
  counts?: Record<string, number>;
};

type AdminNavItem = {
  href: string;
  label: string;
  permission: PlatformAdminPermission;
  group: string;
};

const ADMIN_NAV_ITEMS: AdminNavItem[] = [
  { href: "/admin", label: "Dashboard", permission: PLATFORM_ADMIN_PERMISSIONS.dashboardRead, group: "" },
  { href: "/admin/traffic", label: "Traffic", permission: PLATFORM_ADMIN_PERMISSIONS.dashboardRead, group: "" },
  { href: "/admin/users", label: "Users", permission: PLATFORM_ADMIN_PERMISSIONS.usersRead, group: "Users & businesses" },
  { href: "/admin/locations", label: "Businesses", permission: PLATFORM_ADMIN_PERMISSIONS.locationsRead, group: "Users & businesses" },
  { href: "/admin/membership", label: "Membership", permission: PLATFORM_ADMIN_PERMISSIONS.membershipRead, group: "Users & businesses" },
  { href: "/admin/inbox", label: "Support inbox", permission: PLATFORM_ADMIN_PERMISSIONS.inboxRead, group: "Support" },
  { href: "/admin/reports", label: "Support cases", permission: PLATFORM_ADMIN_PERMISSIONS.reportsRead, group: "Support" },
  { href: "/admin/attention", label: "Attention list", permission: PLATFORM_ADMIN_PERMISSIONS.usersRead, group: "Support" },
  { href: "/admin/recovery", label: "Recovery", permission: PLATFORM_ADMIN_PERMISSIONS.recoveryRead, group: "Support" },
  { href: "/admin/claims", label: "Ownership claims", permission: PLATFORM_ADMIN_PERMISSIONS.locationsRead, group: "Review & safety" },
  { href: "/admin/verification", label: "Business verification", permission: PLATFORM_ADMIN_PERMISSIONS.locationsRead, group: "Review & safety" },
  { href: "/admin/post-safety", label: "Post safety", permission: PLATFORM_ADMIN_PERMISSIONS.reportsRead, group: "Review & safety" },
  { href: "/admin/forum", label: "Owner forum", permission: PLATFORM_ADMIN_PERMISSIONS.forumModerate, group: "Review & safety" },
  { href: "/admin/advertising", label: "Platform advertising", permission: PLATFORM_ADMIN_PERMISSIONS.advertisingManage, group: "Marketing & plugins" },
  { href: "/admin/rewards", label: "Reward campaigns", permission: PLATFORM_ADMIN_PERMISSIONS.advertisingManage, group: "Marketing & plugins" },
  { href: "/admin/notifications", label: "Notifications", permission: PLATFORM_ADMIN_PERMISSIONS.notificationsRead, group: "Marketing & plugins" },
  { href: "/admin/plugins", label: "Plugins", permission: PLATFORM_ADMIN_PERMISSIONS.access, group: "Marketing & plugins" },
  { href: "/admin/team", label: "Admin team", permission: PLATFORM_ADMIN_PERMISSIONS.teamRead, group: "Administration" },
  { href: "/admin/audit", label: "Audit log", permission: PLATFORM_ADMIN_PERMISSIONS.auditRead, group: "Administration" },
  { href: "/admin/system", label: "System", permission: PLATFORM_ADMIN_PERMISSIONS.teamManage, group: "Administration" },
];

function AdminBrandLogo({ className }: { className: string }) {
  const filterId = useId().replaceAll(":", "");
  return (
    <svg aria-hidden="true" className={["h-auto object-contain", className].join(" ")} viewBox="0 0 1527 419" width={1527} height={419}>
      <defs>
        <filter id={filterId} colorInterpolationFilters="sRGB">
          {/* Recolor the existing artwork, preserving its white detail and alpha. */}
          <feColorMatrix type="matrix" values="1.26502674 -0.95561497 0.69058824 0 0 1.18716578 -2.80481283 2.61764706 0 0 1.18716578 -2.80481283 2.61764706 0 0 0 0 0 1 0" />
        </filter>
      </defs>
      <image href="/brand/reylumi-logo-horizontal.png" width={1527} height={419} filter={`url(#${filterId})`} />
    </svg>
  );
}

export function hasAdminPermission(
  context: PlatformAdminContext,
  permission: PlatformAdminPermission,
) {
  return context.permissions.includes(permission);
}

function adminDestinations(context: PlatformAdminContext, counts: Record<string, number>) {
  const can = (permission: PlatformAdminPermission) => hasAdminPermission(context, permission);
  const owner = context.roleSlug === "platform_owner";
  const canConfigure = owner && can(PLATFORM_ADMIN_PERMISSIONS.teamManage);
  const canReviewAds = can(PLATFORM_ADMIN_PERMISSIONS.advertisingReview);
  const navItems = ADMIN_NAV_ITEMS.filter((item) => {
    if (item.href === "/admin/traffic") return owner && can(PLATFORM_ADMIN_PERMISSIONS.access) && can(item.permission);
    if (item.href === "/admin/system") return canConfigure;
    if (item.href === "/admin/plugins") return can(PLATFORM_ADMIN_PERMISSIONS.access) && (owner ? canConfigure : canReviewAds);
    if (item.href === "/admin/attention") return can(PLATFORM_ADMIN_PERMISSIONS.usersRead) || can(PLATFORM_ADMIN_PERMISSIONS.locationsRead);
    return can(item.permission);
  }).map(({ href, label, group }) => ({ href, label, group, count: counts[href] }));
  const tools = navItems.map(({ label, href, group }) => ({ id: href, label, href, detail: group || "Admin" }));
  function include(label: string, href: string, detail: string) {
    tools.push({ id: href, label, href, detail });
  }
  if (canReviewAds) include("Salon ad reviews", "/admin/plugins/campaigns", "Plugins · Campaigns");
  if (canConfigure) {
    include("Email connection", "/admin/system#email", "System · Support");
    include("SMS & verification", "/admin/system#messaging", "System · Twilio");
    include("Payment events", "/admin/system#events", "System · Stripe");
    include("Automatic tax", "/admin/market/tax", "System · Tax");
  }
  return { navItems, tools, canConfigure, canReviewAds, can };
}

export function adminSearchTools(context: PlatformAdminContext) {
  return adminDestinations(context, {}).tools;
}

export function AdminShell({ children, context, counts = {} }: AdminShellProps) {
  const { navItems, tools, canConfigure, canReviewAds, can } = adminDestinations(context, counts);
  const home = navItems[0]?.href ?? "/account";
  const account = <>
    <Link href="/settings?section=personal-profile" className="admin-sidebar-account">
      <span className="admin-avatar" aria-hidden="true">{context.roleName.split(" ").map(word => word[0]).slice(0, 2).join("")}</span>
      <span><strong>{context.roleName}</strong><small>My account</small></span>
    </Link>
    <LogoutButton className="admin-sidebar-logout"><DashboardIcon name="logout"/>Sign out</LogoutButton>
  </>;

  return (
    <div className="admin-workspace min-h-screen bg-white text-zinc-950">
      <aside className="admin-sidebar fixed inset-y-0 left-0 z-30 border-r bg-white">
        <Link aria-label="Reylumi Admin Control Center" className="admin-brand" href={home}>
          <AdminBrandLogo className="admin-brand-logo" />
          <span>Admin</span>
        </Link>
        <AdminNavigation items={navItems} />
        <div className="admin-account-footer">{account}</div>
      </aside>
      <div className="admin-stage">
        <AdminTopbar tools={tools} roleName={context.roleName} canReadReports={can(PLATFORM_ADMIN_PERMISSIONS.reportsRead)} canConfigure={canConfigure} canReviewAds={canReviewAds} canNotifications={can(PLATFORM_ADMIN_PERMISSIONS.notificationsRead)}>
          <AdminNavigation items={navItems} mobile>
            <div className="admin-account-footer">{account}</div>
          </AdminNavigation>
        </AdminTopbar>
        <main className="admin-content mx-auto w-full">{children}</main>
      </div>
    </div>
  );
}

export function AdminPageHeader({
  actions,
  eyebrow,
  title,
  children,
}: {
  actions?: ReactNode;
  children?: ReactNode;
  eyebrow: string;
  title: ReactNode;
}) {
  return (
    <header className="admin-page-header flex flex-col gap-4 border-b border-zinc-200 pb-5 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <p className="text-xs font-bold uppercase tracking-[0.16em] text-orange-700">
          {eyebrow}
        </p>
        <h1 className="mt-2 text-3xl font-black tracking-tight text-zinc-950">
          {title}
        </h1>
        {children ? (
          <div className="mt-2 max-w-3xl text-sm leading-6 text-zinc-600">
            {children}
          </div>
        ) : null}
      </div>
      <div className="admin-header-actions flex flex-wrap gap-2">{actions}<AdminRefresh /></div>
    </header>
  );
}

export function AdminSection({
  children,
  title,
  action,
}: {
  action?: ReactNode;
  children: ReactNode;
  title: string;
}) {
  return (
    <section className="admin-section mt-6">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-lg font-black text-zinc-950">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function AdminMetric({
  label,
  value,
  detail,
}: {
  detail?: string;
  label: string;
  value: ReactNode;
}) {
  return (
    <div className="admin-metric rounded-lg border border-zinc-200 bg-white p-4 shadow-sm">
      <dt className="text-xs font-bold uppercase tracking-[0.12em] text-zinc-500">
        {label}
      </dt>
      <dd className="mt-2 text-3xl font-black text-zinc-950">{value}</dd>
      {detail ? <p className="mt-2 text-xs text-zinc-500">{detail}</p> : null}
    </div>
  );
}

export function StatusBadge({ value }: { value: string | null | undefined }) {
  const label = value ?? "unknown";
  const color =
    label === "active" || label === "resolved" || label === "approved" || label === "delivered" || label === "read"
      ? "border-emerald-200 bg-emerald-50 text-emerald-800"
      : label === "suspended" ||
          label === "urgent" ||
          label === "action_required"
        ? "border-red-200 bg-red-50 text-red-800"
        : label === "closed" || label === "archived" || label === "revoked" || label === "deleted" || label === "inactive"
          ? "border-zinc-200 bg-zinc-100 text-zinc-700"
          : "border-orange-200 bg-orange-50 text-orange-800";

  return (
    <span
      className={[
        `admin-status status-${label} inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-bold`,
        color,
      ].join(" ")}
    >
      {label.replaceAll("_", " ")}
    </span>
  );
}

export function AdminTable({
  children,
  columns,
}: {
  children: ReactNode;
  columns: ReactNode;
}) {
  return (
    <div className="admin-table overflow-hidden rounded-lg border border-zinc-200 bg-white shadow-sm">
      <div className="hidden border-b border-zinc-200 bg-zinc-50 px-4 py-3 text-xs font-bold uppercase tracking-[0.08em] text-zinc-500 md:grid">
        {columns}
      </div>
      <div className="divide-y divide-zinc-200">{children}</div>
    </div>
  );
}

export function EmptyState({
  title,
  children,
}: {
  children?: ReactNode;
  title: string;
}) {
  return (
    <div className="admin-empty rounded-lg border border-dashed border-zinc-300 bg-white p-6 text-center">
      <h3 className="text-base font-black text-zinc-950">{title}</h3>
      {children ? <div className="mt-2 text-sm text-zinc-600">{children}</div> : null}
    </div>
  );
}

export function FieldGrid({ children }: { children: ReactNode }) {
  return (
    <dl className="rounded-lg border border-zinc-200 bg-white px-4 shadow-sm">
      {children}
    </dl>
  );
}

export function Field({
  label,
  value,
}: {
  label: ReactNode;
  value: ReactNode;
}) {
  return (
    <div className="border-b border-zinc-200 py-3 last:border-b-0 sm:grid sm:grid-cols-3 sm:gap-4">
      <dt className="text-sm font-semibold text-zinc-500">{label}</dt>
      <dd className="mt-1 break-words text-sm text-zinc-950 sm:col-span-2 sm:mt-0">
        {value ?? "—"}
      </dd>
    </div>
  );
}

export function TextInput({
  defaultValue,
  label,
  name,
  required = false,
}: {
  defaultValue?: string | null;
  label: string;
  name: string;
  required?: boolean;
}) {
  return (
    <label className="block">
      <span className="text-sm font-semibold text-zinc-700">{label}</span>
      <input
        className="mt-1 w-full rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm outline-none focus:border-zinc-950"
        defaultValue={defaultValue ?? ""}
        name={name}
        required={required}
        type="text"
      />
    </label>
  );
}

export function TextArea({
  defaultValue,
  label,
  name,
  required = false,
  rows = 4,
}: {
  defaultValue?: string | null;
  label: string;
  name: string;
  required?: boolean;
  rows?: number;
}) {
  return (
    <label className="block">
      <span className="text-sm font-semibold text-zinc-700">{label}</span>
      <textarea
        className="mt-1 w-full rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm outline-none focus:border-zinc-950"
        defaultValue={defaultValue ?? ""}
        name={name}
        required={required}
        rows={rows}
      />
    </label>
  );
}

export function SelectInput({
  defaultValue,
  label,
  name,
  options,
}: {
  defaultValue?: string | null;
  label: string;
  name: string;
  options: Array<{ label: string; value: string }>;
}) {
  return (
    <label className="block">
      <span className="text-sm font-semibold text-zinc-700">{label}</span>
      <select
        aria-label={label}
        className="mt-1 w-full rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm outline-none focus:border-zinc-950"
        defaultValue={defaultValue ?? ""}
        name={name}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function SubmitButton({ children }: { children: ReactNode }) {
  return (
    <PendingSubmitButton pendingLabel="Processing…"
      className="rounded-md bg-zinc-950 px-4 py-2 text-sm font-bold text-white shadow-sm transition hover:bg-zinc-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-950"
      type="submit"
    >
      {children}
    </PendingSubmitButton>
  );
}

export function SecondaryLink({
  children,
  href,
}: {
  children: ReactNode;
  href: string;
}) {
  return (
    <Link
      className="rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm font-bold text-zinc-800 shadow-sm transition hover:border-zinc-400"
      href={href}
    >
      {children}
    </Link>
  );
}

export function SearchForm({
  actionLabel = "Search",
  children,
  defaultQuery,
  filters,
  placeholder = "Search by name or keyword",
}: {
  actionLabel?: string;
  children?: ReactNode;
  defaultQuery?: string | null;
  filters?: ReactNode;
  placeholder?: string;
}) {
  const filterContent = children ?? filters;

  return (
    <AdminSearchContainer>
      <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_auto_auto_auto] md:items-end">
        <label className="block">
          <span className="text-sm font-semibold text-zinc-700">Search</span>
          <input
            className="mt-1 w-full rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm outline-none focus:border-zinc-950"
            defaultValue={defaultQuery ?? ""}
            name="q"
            placeholder={placeholder}
            type="search"
          />
        </label>
        <SearchSubmitButton
          className="rounded-md bg-orange-600 px-4 py-2 text-sm font-bold text-white shadow-sm transition hover:bg-orange-700"
          type="submit"
        >
          <DashboardIcon name="search" />{actionLabel}
        </SearchSubmitButton>
        <AdminResetFilters />
        {filterContent ? <div className="admin-filter-trigger">
        <CompactFilters label="Search filters">
          {filterContent ? <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{filterContent}</div> : null}
          <SearchSubmitButton pendingLabel="Applying…" type="submit" className="mt-3 min-h-11 rounded-md bg-orange-600 px-4 text-sm font-semibold text-white">Apply filters</SearchSubmitButton>
        </CompactFilters>
        </div> : null}
      </div>
    </AdminSearchContainer>
  );
}

export function Pagination({
  page,
  pageSize,
  total,
  basePath,
  query,
}: {
  basePath: string;
  page: number;
  pageSize: number;
  query?: Record<string, string | null | undefined>;
  total: number;
}) {
  const hasPrevious = page > 1;
  const hasNext = page * pageSize < total;
  const buildHref = (nextPage: number) => {
    const params = new URLSearchParams();
    params.set("page", String(nextPage));
    params.set("pageSize", String(pageSize));

    for (const [key, value] of Object.entries(query ?? {})) {
      if (value) {
        params.set(key, value);
      }
    }

    return `${basePath}?${params.toString()}`;
  };

  return (
    <div role="navigation" aria-label="Pagination" className="admin-pagination mt-4 flex flex-wrap items-center justify-between gap-3 text-sm text-zinc-600">
      <p>
        {total === 0 ? "0 results" : `${(page-1)*pageSize+1}–${Math.min(page*pageSize,total)} of ${total}`} · Page {page}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <FeedbackSearchForm action={basePath} className="admin-page-size flex items-center gap-2">
          {Object.entries(query ?? {}).filter(([key, value]) => value && key !== "page" && key !== "pageSize").map(([key, value]) => <input key={key} type="hidden" name={key} value={value!} />)}
          <label className="flex items-center gap-2">Rows<select aria-label="Rows per page" name="pageSize" defaultValue={String(pageSize)}>{[...new Set([10,25,50,100,pageSize])].sort((a,b) => a-b).map(size => <option key={size} value={size}>{size}</option>)}</select></label>
          <SearchSubmitButton pendingLabel="Applying…" type="submit" className="dashboard-button">Apply</SearchSubmitButton>
        </FeedbackSearchForm>
        {hasPrevious ? (
          <Link
            className="rounded-md border border-zinc-300 bg-white px-3 py-1.5 font-bold text-zinc-800"
            href={buildHref(page - 1)}
          >
            <DashboardIcon name="previous" />Previous
          </Link>
        ) : null}
        {hasNext ? (
          <Link
            className="rounded-md border border-zinc-300 bg-white px-3 py-1.5 font-bold text-zinc-800"
            href={buildHref(page + 1)}
          >
            Next<DashboardIcon name="next" />
          </Link>
        ) : null}
      </div>
    </div>
  );
}

export function formatAdminDateTime(value: string | null | undefined) {
  if (!value) {
    return "-";
  }

  try {
    return new Intl.DateTimeFormat("en-US", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "America/Chicago",
    }).format(new Date(value)) + " CT";
  } catch {
    return value;
  }
}

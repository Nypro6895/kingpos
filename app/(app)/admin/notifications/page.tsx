import { withExperiencePage } from "@/components/experience-page";
import Link from "next/link";
import { AdminPageHeader, AdminSection, EmptyState, Pagination, SearchForm, StatusBadge, formatAdminDateTime } from "../_components/admin-ui";
import { NotificationComposer } from "../_components/notification-composer";
import { EntityPicker } from "../_components/entity-picker";
import { requirePlatformAdmin } from "@/lib/platform-admin/auth";
import { PLATFORM_ADMIN_PERMISSIONS as P } from "@/lib/platform-admin/permissions";
import { listAdminNotifications } from "@/lib/platform-admin/workflows";

async function AdminNotificationsPage({ searchParams }: { searchParams: Promise<Record<string,string|string[]|undefined>> }) {
  const context = await requirePlatformAdmin(P.notificationsRead);
  const canLookup = context.permissions.includes(P.usersRead);
  const canCompose = canLookup && context.permissions.includes(P.notificationsSend);
  const params = await searchParams;
  const read = (key: string) => typeof params[key] === "string" ? params[key] as string : undefined;
  const userId = read("userId");
  const messages = await listAdminNotifications({ page: read("page"), pageSize: read("pageSize"), q: read("q"), userId });
  const filteredName = messages.items.find(item => item.recipient_user_id === userId)?.recipient_name;
  const filteredLabel = userId ? `${filteredName ?? "User"} · ${userId.slice(0, 8)}` : "";
  return <>
    <AdminPageHeader eyebrow="Communication" title="Notifications" actions={canCompose ? <a className="dashboard-link admin-touch-link" href="#delivery-history">Delivery history ↓</a> : undefined}>
      {canCompose ? "Send targeted in-app messages and review delivery history." : "Review in-app notification delivery history."} Advertising announcements are managed separately.
    </AdminPageHeader>
    {canCompose && <AdminSection title="New notification">
      <details className="rounded-lg border bg-white px-3 sm:px-4">
        <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold">Compose a message</summary>
        <div className="max-w-3xl pb-4"><NotificationComposer /></div>
      </details>
    </AdminSection>}
    <div id="delivery-history" tabIndex={-1}>
    <SearchForm defaultQuery={read("q")} placeholder="Search title or recipient name">
      {canLookup ? <EntityPicker kind="user" name="userId" label="Recipient" defaultValue={userId} defaultLabel={filteredLabel} inlineResults /> : null}
    </SearchForm>
    </div>
    {userId && <div className="mt-2 flex flex-wrap items-center gap-2 text-sm [overflow-wrap:anywhere]">
      <span>History for <strong>{filteredLabel}</strong></span>
      {canCompose && <Link className="inline-flex min-h-11 items-center font-semibold text-[var(--admin-link)]"
        href={`/admin/users/${userId}?notify=1#send-notification`}>Open recipient profile →</Link>}
    </div>}
    <AdminSection title="Delivery history">
      {messages.items.length ? <div className="grid gap-3">{messages.items.map(message => <article key={message.id}
        className="min-w-0 rounded-lg border bg-white p-3 [overflow-wrap:anywhere] sm:p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-base font-semibold">{message.title}</h2>
            {canLookup ? <Link href={`/admin/users/${message.recipient_user_id}`} className="inline-flex min-h-11 max-w-full items-center text-sm text-[var(--admin-link)]">
              {message.recipient_name ?? "Unnamed user"}
            </Link> : <p className="text-sm">{message.recipient_name ?? "Unnamed user"}</p>}
          </div>
          <StatusBadge value={message.read_at ? "read" : message.delivery_status} />
        </div>
        <p className="mt-2 whitespace-pre-wrap text-sm text-zinc-700">{message.body}</p>
        <p className="mt-3 text-xs text-zinc-500">{message.sender_name ?? "Admin"} · {formatAdminDateTime(message.created_at)}{message.read_at ? ` · Read ${formatAdminDateTime(message.read_at)}` : ""}</p>
        <details className="text-xs text-zinc-500">
          <summary className="min-h-11 cursor-pointer py-3">Internal send reason</summary>
          <p className="whitespace-pre-wrap">{message.reason}</p>
        </details>
        {message.delivery_status === "suppressed" && <p className="mt-2 text-xs text-amber-800">Not delivered because of recipient preferences.</p>}
      </article>)}</div> : <EmptyState title="No notifications found" />}
      <Pagination basePath="/admin/notifications" page={messages.page} pageSize={messages.page_size} total={messages.total} query={{ q: read("q"), userId }} />
    </AdminSection>
  </>;
}

export default withExperiencePage(AdminNotificationsPage, { admin: true });

"use client";
import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { useExperienceScope } from "@/components/experience-scope";
import { SubmitButton } from "@/components/submit-button";
import { confirmNoShowHistory } from "@/components/booking-ui/no-show-confirmation";
import {
  runNotificationBookingAction,
} from "@/app/notifications/actions";
import {
  acceptStaffInviteByRequestFormAction,
  declineStaffInviteByRequestFormAction,
  cancelStaffSalonApplicationFormAction,
} from "@/app/staff/actions";
import {
  NOTIFICATIONS_VIEWED,
  NOTIFICATIONS_REFRESH,
  queueViewedNotification,
  readFeedItems,
} from "@/lib/notification-client";
import { observeNotificationViews } from "@/lib/notification-visibility";
import { canRetainNotificationPopup, openRetainedNotificationPreview } from "@/lib/notification-preview-client";
import { beginNotificationBookingCommit, publishNotificationBookingCommit } from "@/lib/notification-booking-commit-client";
import { nextExperienceTraceOperation, recordExperienceTrace } from "@/lib/experience-trace";
import { NotificationActionLabel, NotificationBody, NotificationMeta, NotificationTitle } from "./notification-meta";
import type {
  NotificationFeedItem,
  NotificationFeedAction,
} from "@/types/notifications";

function NotificationAvatar({ item }: { item: NotificationFeedItem }) {
  const __vt = useWorkspaceTranslation();

  const [failed, setFailed] = useState(false);
  const kind = item.notificationType ?? item.kindLabel.toLowerCase();
  const paths = /booking|appointment/.test(kind)
    ? "M4 5h16v15H4z M8 3v4 M16 3v4 M4 10h16"
    : /comment|reply/.test(kind)
      ? "M4 4h16v12H9l-5 4z"
      : /like/.test(kind)
        ? "M12 20L3 11C-1 3 8 1 12 7C16 1 25 3 21 11z"
        : /receipt|payment/.test(kind)
          ? "M6 3h12v18l-3-2-3 2-3-2-3 2z M9 7h6 M9 11h6"
          : /security|login/.test(kind)
            ? "M5 4l7-2 7 2v8c0 5-7 9-7 9s-7-4-7-9z M9 11l2 2 4-4"
            : /post|photo|publication/.test(kind)
              ? "M3 3h18v18H3z M3 17l5-5 4 4 4-7 5 8 M7 7h1"
              : /check_in/.test(kind)
                ? "M4 12l5 5L20 6"
                : /follow/.test(kind)
                  ? "M9 3a4 4 0 1 0 0 8a4 4 0 1 0 0-8 M2 21v-3c0-6 14-6 14 0v3 M19 7v6 M16 10h6"
                  : "M9 3a4 4 0 1 0 0 8a4 4 0 1 0 0-8 M2 21v-3c0-6 14-6 14 0v3 M18 4l3 3-3 3";
  if (item.thumbnailUrl && !failed)
    return (
      <img
        src={item.thumbnailUrl}
        alt={__vt("")}
        onError={() => setFailed(true)}
        className="h-10 w-10 shrink-0 rounded-lg object-cover"
      />
    );
  return (
    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-blue-50 text-blue-600">
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        className="h-5 w-5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d={paths} />
      </svg>
    </span>
  );
}
function NotificationContent({ item }: { item: NotificationFeedItem }) {
  const __vt = useWorkspaceTranslation();

  return (
    <>
      <NotificationAvatar item={item} />
      <span className="min-w-0 [overflow-wrap:anywhere]">
        <span className="block text-sm font-semibold leading-5 text-zinc-950">
          <NotificationTitle item={item} />
        </span>
        {item.body && (
          <span className={item.appointmentSummary
            ? "mt-1 block whitespace-pre-line text-sm font-medium leading-5 text-zinc-900"
            : "mt-1 block whitespace-pre-line text-sm leading-5 text-zinc-700"}>
            <NotificationBody item={item} />
          </span>
        )}
        {item.appointmentSummary && item.appointmentSummary !== item.body && (
          <span className="mt-1 block whitespace-pre-line text-sm leading-5 text-zinc-700">{item.appointmentSummary}</span>
        )}
        <span className="mt-1 block text-xs leading-4 text-zinc-500 empty:hidden">
          <NotificationMeta item={item} />
        </span>
      </span>
      <span
        aria-label={__vt(item.unread ? "Unread" : undefined)}
        className={`mt-2 h-2 w-2 rounded-full ${item.unread ? "bg-blue-600" : ""}`}
      />
    </>
  );
}
const actionBase =
  "inline-flex min-h-11 min-w-11 max-w-full items-center justify-center rounded-md px-3 text-center text-sm font-semibold [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50";
const buttonClass = `${actionBase} bg-blue-50 text-blue-700 enabled:hover:bg-blue-100`;
const primaryClass = `${actionBase} bg-blue-700 text-white enabled:hover:bg-blue-800`;
const cancelClass = `${actionBase} text-red-700 enabled:hover:bg-red-50`;
function NotificationActions({ action }: { action: NotificationFeedAction }) {
  if (action.type === "open-app") return null;
  if (action.type === "staff-invite")
    return (
      <div className="flex flex-wrap gap-2">
        {[
          [acceptStaffInviteByRequestFormAction, "Accept"],
          [declineStaffInviteByRequestFormAction, "Decline"],
        ].map(([handler, label]) => (
          <form
            key={label as string}
            action={handler as typeof acceptStaffInviteByRequestFormAction}
          >
            <input name="request_id" type="hidden" value={action.requestId} />
            <SubmitButton className={buttonClass} type="submit">
              <WorkspaceText text={label as string} />
            </SubmitButton>
          </form>
        ))}
      </div>
    );
  if (action.type === "staff-application")
    return (
      <form action={cancelStaffSalonApplicationFormAction}>
        <input name="request_id" type="hidden" value={action.requestId} />
        <SubmitButton className={buttonClass} type="submit">
          <WorkspaceText text="Cancel application" />
        </SubmitButton>
      </form>
    );
  return (
    <Link className={buttonClass} href={action.href}>
      <WorkspaceText text={action.label} />
    </Link>
  );
}
type BookingNotificationActionProps = {
  item: NotificationFeedItem; onResolved?: (message: string) => void; isCurrent?: () => boolean;
  targetScoped?: boolean; targetSalonId?: string; onReload?: () => void;
};
export function BookingNotificationActions(props: BookingNotificationActionProps) {
  const experience = useExperienceScope();
  return <BookingNotificationActionContent key={`${experience?.context.scope ?? "guest"}:${experience?.context.viewerId ?? ""}:${props.item.id}:${props.item.booking?.updatedAt ?? ""}`} {...props} />;
}
function BookingNotificationActionContent({ item, onResolved, isCurrent, targetScoped, targetSalonId, onReload }: BookingNotificationActionProps) {
  const [pending, setPending] = useState(false),
    [resolved, setResolved] = useState<string | null>(null),
    [error, setError] = useState("");
  const [cancelReview, setCancelReview] = useState(false);
  const reviewFocus = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<HTMLButtonElement>(null);
  const wasReviewing = useRef(false);
  const translate = useWorkspaceTranslation();
  useLayoutEffect(() => {
    if (cancelReview) reviewFocus.current?.focus();
    else if (wasReviewing.current) returnFocus.current?.focus();
    wasReviewing.current = cancelReview;
  }, [cancelReview]);
  const experience = useExperienceScope();
  const scope = experience?.context.scope, viewer = experience?.context.viewerId;
  const validate = experience?.validate;
  const lifecycle = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    const controller = new AbortController(); lifecycle.current = controller;
    const reset = () => controller.abort();
    for (const name of ["reylumi:experience-reset", "reylumi:app-local-reset", "reylumi:experience-scope-changed"]) window.addEventListener(name, reset);
    return () => { controller.abort(); for (const name of ["reylumi:experience-reset", "reylumi:app-local-reset", "reylumi:experience-scope-changed"]) window.removeEventListener(name, reset); };
  }, [scope, viewer, item.id, item.booking?.updatedAt]);
  const lock = useRef(false);
  const booking = item.booking;
  if (resolved) return onResolved ? null : <p role="status" className="text-sm text-teal-700"><WorkspaceText text={resolved} /></p>;
  if (!booking?.actionable || !["owner_manager", "staff"].includes(booking.recipientKind) || item.action.type !== "open-app" || !experience?.context.authenticated || !viewer)
    return null;
  const notificationId = item.action.notificationId;
  async function run(command: "confirm" | "cancel") {
    const signal = lifecycle.current?.signal;
    const current = () => Boolean(signal && !signal.aborted && (!isCurrent || isCurrent()));
    if (lock.current || !booking || !current()) return;
    const operation = command === "confirm" ? nextExperienceTraceOperation() : 0;
    const started = operation ? performance.now() : 0;
    if (operation) recordExperienceTrace("booking.confirm", { operation });
    lock.current = true;
    setPending(true);
    setError("");
    const finishCommit = targetScoped && targetSalonId && scope && viewer
      ? beginNotificationBookingCommit({ scope, viewerId: viewer, salonId: targetSalonId, bookingId: booking.id, expectedUpdatedAt: booking.updatedAt }) : undefined;
    try {
      // Retained popup commands recheck fresh session/recipient/target grants
      // inside their own server transaction. The shell is not their authority.
      if (!targetScoped && !await validate?.(true, true)) {
        if (current()) setError("Could not verify your access. Please try again.");
        return;
      }
      if (!current()) return;
      let result = await runNotificationBookingAction({
        notificationId,
        command,
        expectedUpdatedAt: booking.updatedAt,
      });
      if (!current()) return;
      if ("noShowHistory" in result && result.noShowHistory?.length) {
        if (!(await confirmNoShowHistory(result.noShowHistory, signal)) || !current()) return;
        if (!targetScoped && !await validate?.(true, true)) {
          if (current()) setError("Could not verify your access. Please try again.");
          return;
        }
        if (!current()) return;
        result = await runNotificationBookingAction({
          notificationId,
          command,
          expectedUpdatedAt: booking.updatedAt,
          acknowledgeNoShow: true,
        });
      }
      if (!current()) return;
      if (!result.ok)
        setError(result.message ?? "Unable to update appointment.");
      else {
        if ("viewerId" in result && result.viewerId !== viewer) { setError("Your account changed. Open this appointment again."); return; }
        if (targetScoped && (result.salonId !== targetSalonId || result.committedBooking?.id !== booking.id)) {
          setError("The appointment response could not be verified. Reload it before trying again."); return;
        }
        if (scope && viewer && "viewerId" in result && result.viewerId === viewer && "salonId" in result && typeof result.salonId === "string"
          && "committedBooking" in result && result.committedBooking)
          publishNotificationBookingCommit({ scope, viewerId: viewer, salonId: result.salonId, expectedUpdatedAt: booking.updatedAt, committedBooking: result.committedBooking });
        const message = result.message ?? (command === "cancel" ? "Appointment cancelled." : "Appointment confirmed.");
        setResolved(message);
        onResolved?.(message);
        if (operation) recordExperienceTrace("booking.committed", { operation, durationMs: performance.now() - started });
        window.dispatchEvent(
          new CustomEvent(NOTIFICATIONS_REFRESH, {
            detail: { newItems: true },
          }),
        );
      }
    } catch {
      if (current()) setError("Unable to update appointment. Please try again.");
    } finally {
      finishCommit?.();
      lock.current = false;
      if (current()) setPending(false);
    }
  }
  return (
    <div>
      {!cancelReview ? <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={pending}
          className={primaryClass}
          onClick={() => void run("confirm")}
        >
          <WorkspaceText text={pending ? "Saving..." : "Confirm"} />
        </button>
        {["owner_manager", "staff"].includes(booking.recipientKind) && (
          <button
            ref={returnFocus}
            type="button"
            disabled={pending}
            className={cancelClass}
            onClick={() => setCancelReview(true)}
          >
            <WorkspaceText text="Cancel" />
          </button>
        )}
      </div> : <div className="rounded-lg border border-zinc-200 p-3" role="group" aria-label={translate("Cancel appointment")}>
        <p className="text-sm"><WorkspaceText text="Cancel this appointment?" /></p>
        {booking.recipientKind === "staff" && <p className="mt-2 text-xs text-zinc-600"><WorkspaceText text="This cancels the entire appointment, including all services. The customer will be asked to choose another date or time." /></p>}
        <div className="mt-2 flex flex-wrap gap-2">
          <button ref={reviewFocus} type="button" className={buttonClass} disabled={pending} onClick={() => { setError(""); setCancelReview(false); }}>
            <WorkspaceText text="Keep appointment" />
          </button>
          <button type="button" className={cancelClass} disabled={pending} onClick={() => void run("cancel")}>
            <WorkspaceText text={pending ? "Saving..." : "Confirm cancellation"} />
          </button>
        </div>
      </div>}
      {error && (
        <p role="alert" className="mt-1 text-sm text-red-700 [overflow-wrap:anywhere]">
          <WorkspaceText text={error} />
          {onReload && <button type="button" className={buttonClass} disabled={pending} onClick={onReload}><NotificationActionLabel label="Reload appointment" /></button>}
        </p>
      )}
    </div>
  );
}
function NotificationRow({ item }: { item: NotificationFeedItem }) {
  const experience = useExperienceScope();
  const rowClass =
    "grid min-h-11 w-full grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-2 px-3 py-3 text-left focus-visible:outline-2 focus-visible:-outline-offset-2";
  const action = item.action;
  const crossWorkspace = action.type === "open-app" && Boolean(action.workspaceId) && action.workspaceId !== experience?.context.workspaceId;
  const openHref = action.type === "open-app" ? `/notifications/open/${encodeURIComponent(action.notificationId)}` : "/notifications";
  const closePopover = (event: MouseEvent<HTMLAnchorElement>) => { event.currentTarget.closest("details[data-dismissible-popover]")?.removeAttribute("open"); };
  const content = <NotificationContent item={item} />;
  const directSupportLink = action.type === "open-app" && !action.workspaceId &&
    /^\/support\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(action.href);
  const openPopup = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || action.type !== "open-app"
      || !canRetainNotificationPopup(item) || !experience?.context.authenticated || !experience.context.viewerId) return;
    if (openRetainedNotificationPreview({ id: action.notificationId, viewerId: experience.context.viewerId, scope: experience.context.scope })) {
      event.preventDefault(); closePopover(event);
    }
  };
  return (
    <article
      data-notification-id={
        action.type === "open-app" ? action.notificationId : undefined
      }
      data-unread={item.unread}
    >
      {action.type === "open-app" && directSupportLink ? (
        <Link
          href={action.href}
          prefetch={false}
          className={`${rowClass} hover:bg-zinc-50`}
          onClick={(event) => {
            queueViewedNotification(action.notificationId);
            event.currentTarget.closest("details[data-dismissible-popover]")?.removeAttribute("open");
          }}
        >
          {content}
        </Link>
      ) : action.type === "open-app" && canRetainNotificationPopup(item) ? (
        <a href={openHref} className={`${rowClass} hover:bg-zinc-50`} onClick={openPopup}>{content}</a>
      ) : action.type === "open-app" && crossWorkspace ? (
        // A workspace change needs a fresh document/provider. Reusing retained
        // Staff RSC state would correctly trip its identity-change recovery.
        <a href={openHref} className={`${rowClass} hover:bg-zinc-50`} onClick={closePopover}>{content}</a>
      ) : action.type === "open-app" ? (
        <Link prefetch={false} href={openHref}
          className={`${rowClass} hover:bg-zinc-50`}
          onClick={closePopover}>
          {content}
        </Link>
      ) : (
        <div className={rowClass}>
          <NotificationContent item={item} />
        </div>
      )}
      <div className="pb-3 pl-[3.75rem] pr-3 empty:hidden">
        <NotificationActions action={action} />
        <BookingNotificationActions item={item} />
      </div>
    </article>
  );
}
export function NotificationFeedList({
  items,
  emptyLabel = "No notifications yet.",
  compact = false,
}: {
  items: NotificationFeedItem[];
  emptyLabel?: string;
  compact?: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [viewed, setViewed] = useState<string[]>([]);
  const [currentItems, setCurrentItems] = useState(items);
  if (currentItems !== items) {
    setCurrentItems(items);
    if (viewed.length) setViewed([]);
  }
  useEffect(() => {
    const update = (event: Event) =>
      setViewed((ids) =>
        Array.from(
          new Set([...ids, ...(event as CustomEvent<string[]>).detail]),
        ),
      );
    window.addEventListener(NOTIFICATIONS_VIEWED, update);
    return () => window.removeEventListener(NOTIFICATIONS_VIEWED, update);
  }, []);
  useEffect(() => {
    if (!root.current) return;
    return observeNotificationViews(root.current, queueViewedNotification);
  }, [items]);
  if (!items.length)
    return <p className="px-3 py-5 text-sm text-zinc-500"><WorkspaceText text={emptyLabel} /></p>;
  return (
    <div
      ref={root}
      data-compact={compact}
      className="divide-y divide-zinc-100 overflow-hidden rounded-md bg-white"
    >
      {readFeedItems(items, viewed).map((item) => (
        <NotificationRow key={item.id} item={item} />
      ))}
    </div>
  );
}

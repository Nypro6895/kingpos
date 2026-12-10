"use client";
import { WorkspaceText } from "@/components/workspace-language";
import { usePathname } from "next/navigation";
import { subscribePosChanges } from "@/lib/pos-workspace-sync";
import { usePortableWorkspaceState } from "../portable-workspace-state";
import { useEffect, useState } from "react";
import { PORTABLE_OPERATIONS_CHANGED } from "@/lib/portable-operations";
import { PortableLocalTickets } from "@/app/pos/portable/portable-local-tickets";
import {
  correctPortableClosedPosTicketInline,
  getPortableTicketData,
  type PortableTicketItemRow,
  type PortableTicketRow,
} from "@/app/pos/portable/actions";
import {
  DailyPosTicketCard,
  type EditablePosTicket,
} from "@/app/pos-tickets/closed-ticket-correction-form";
import { searchTextMatches } from "@/lib/search-normalization";
import { ticketGiftSearchValues } from "@/lib/pos-ticket-financial-view";
import { TicketFilters } from "@/app/pos-tickets/ticket-filters";
import { PortableReceiptPrintActions } from "@/components/portable-receipt-print-actions";

function formatMoney(value: number) {
  return new Intl.NumberFormat("en-US", {
    currency: "USD",
    style: "currency",
  }).format(value);
}

function formatLocalDateHeader(value: string, timeZone: string) {
  const [year, month, day] = value.split("-").map(Number);

  if (!year || !month || !day) {
    return value;
  }

  return new Intl.DateTimeFormat("en-US", {
    day: "numeric",
    month: "short",
    timeZone,
    weekday: "short",
    year: "numeric",
  }).format(new Date(Date.UTC(year, month - 1, day, 12)));
}

function formatLocalDateCompact(value: string, timeZone: string) {
  const [year, month, day] = value.split("-").map(Number);

  if (!year || !month || !day) {
    return value;
  }

  return new Intl.DateTimeFormat("en-US", {
    day: "numeric",
    month: "short",
    timeZone,
    year: "numeric",
  }).format(new Date(Date.UTC(year, month - 1, day, 12)));
}

function formatTime(value: string, timeZone: string) {
  return new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone,
  }).format(new Date(value));
}

function getPortableTicketFilterHref({
  date,
  q,
}: {
  date: string;
  q?: string;
}) {
  const params = new URLSearchParams({ date });

  if (q) {
    params.set("q", q);
  }

  return `/pos/portable/ticket?${params.toString()}`;
}

function statusLabel(value: string) {
  return value.replace(/_/g, " ");
}

function turnSearchText(item: PortableTicketItemRow) {
  return `${item.runningTurnBig ?? "-"} | ${item.runningTurnSmall ?? "-"}`;
}

function itemLineTotal(item: PortableTicketItemRow) {
  if (item.turnParts.length === 0) {
    return item.lineTotal;
  }

  return item.turnParts.reduce((total, part) => total + part.amount, 0);
}

function normalizeServiceLookupName(value: string | null | undefined) {
  return value?.trim().toLocaleLowerCase("en-US") ?? "";
}

function resolvePortableTicketServiceId(
  item: PortableTicketItemRow,
  services: Array<{ id: string; name: string }>,
) {
  if (item.serviceId) {
    return item.serviceId;
  }

  const serviceName = normalizeServiceLookupName(item.serviceName);

  if (!serviceName || serviceName === "service") {
    return null;
  }

  return (
    services.find(
      (service) => normalizeServiceLookupName(service.name) === serviceName,
    )?.id ?? null
  );
}

function buildDailyTicketNumbers(tickets: PortableTicketRow[]) {
  const numbers = new Map<string, number>();

  [...tickets]
    .sort(
      (left, right) =>
        new Date(left.openedAt).getTime() - new Date(right.openedAt).getTime() ||
        left.ticketSequence - right.ticketSequence,
    )
    .forEach((ticket, index) => numbers.set(ticket.id, index + 1));

  return numbers;
}

function toEditableTicket(
  ticket: PortableTicketRow,
  services: Array<{ id: string; name: string }>,
): EditablePosTicket {
  return {
    financial_sources: ticket.financial_sources,
    adjustments: ticket.adjustments.map((adjustment) => ({
      action: adjustment.action,
      event_action: adjustment.eventAction,
      financial_input_event_id: adjustment.financialInputEventId,
      financial_before_values: adjustment.financialInputBeforeValues,
      financial_after_values: adjustment.financialInputAfterValues,
      after_snapshot: adjustment.afterSnapshot,
      before_snapshot: adjustment.beforeSnapshot,
      created_at: adjustment.createdAt,
      created_by: adjustment.createdBy,
      created_by_user: adjustment.createdByUser
        ? {
            display_name: adjustment.createdByUser.displayName,
            email: adjustment.createdByUser.email,
            id: adjustment.createdByUser.id,
          }
        : null,
      id: adjustment.id,
      reason: adjustment.reason,
      ticket_id: adjustment.ticketId,
    })),
    customer: ticket.customerName
      ? {
          email: ticket.customerEmail,
          id: ticket.customerId ?? ticket.id,
          name: ticket.customerName,
          phone: ticket.customerPhone,
        }
      : null,
    discount_type: ticket.discountType,
    discount_value: ticket.discountValue,
    ticket_number: ticket.ticketNumber,
    created_at: ticket.createdAt,
    id: ticket.id,
    opened_at: ticket.openedAt,
    workspace_revision: ticket.workspaceRevision,
    source_booking_id: ticket.sourceBookingId,
    staff_earnings: ticket.staffEarnings.map((earning) => ({
      manual_tip_amount: earning.manualTipAmount,
      staff_id: earning.staffId,
      tip_amount: earning.tipAmount,
      tip_is_manual: earning.tipIsManual,
    })),
    status: ticket.status,
    tax_rate: ticket.taxRate,
    ticket_items: ticket.items.map((item) => {
      const serviceId = resolvePortableTicketServiceId(item, services);
      const serviceName =
        item.serviceName ||
        services.find((service) => service.id === serviceId)?.name ||
        "Service";

      return {
        assigned_staff: item.staffId
          ? {
              display_name: item.staffName ?? "Select staff",
              id: item.staffId,
              job_title: null,
            }
          : null,
        assigned_staff_id: item.staffId,
        created_at: item.createdAt,
        id: item.id,
        line_total: itemLineTotal(item),
        running_turns: {
          big: item.runningTurnBig,
          small: item.runningTurnSmall,
        },
        service: serviceId
          ? {
              id: serviceId,
              name: serviceName,
            }
          : null,
        service_id: serviceId,
        service_name_snapshot: serviceName,
        turn_parts: item.turnParts.map((part) => ({
          amount: part.amount,
          created_at: part.createdAt,
          id: part.id,
          staff_id: part.staffId ?? undefined,
          ticket_id: part.ticketId,
          ticket_item_id: part.ticketItemId,
          turn_index: part.turnIndex,
          turn_type: part.turnType,
          work_date: part.workDate,
        })),
      };
    }),
    tip_type: ticket.tipType,
    tip_value: ticket.tipValue,
  };
}

function ticketMatchesSearch(
  ticket: PortableTicketRow,
  query: string,
  dailyNumber: number,
  timeZone: string,
) {
  const searchableValues = [
    String(dailyNumber),
    `#${dailyNumber}`,
    ticket.ticketNumber,
    statusLabel(ticket.status),
    ticket.customerName ?? "Walk-in Customer",
    ticket.customerPhone ?? "",
    formatTime(ticket.openedAt, timeZone),
    ticket.closedAt ? formatTime(ticket.closedAt, timeZone) : "",
    String(ticket.serviceCount),
    ...ticketGiftSearchValues(ticket.financial_sources),
    ...ticket.items.flatMap((item) => [
      item.staffName ?? "",
      item.serviceName,
      turnSearchText(item),
      String(item.runningTurnBig ?? ""),
      String(item.runningTurnSmall ?? ""),
      String(itemLineTotal(item)),
      formatMoney(itemLineTotal(item)),
      ...item.turnParts.flatMap((part) => [
        part.turnType,
        String(part.amount),
        formatMoney(part.amount),
      ]),
    ]),
    String(ticket.subtotal),
    formatMoney(ticket.subtotal),
    String(ticket.tipAmount),
    formatMoney(ticket.tipAmount),
    String(ticket.total),
    formatMoney(ticket.total),
    String(ticket.paid),
    formatMoney(ticket.paid),
    String(Math.max(0, ticket.remaining)),
    formatMoney(Math.max(0, ticket.remaining)),
  ];

  return searchTextMatches(searchableValues, query);
}

function filterTicketsBySearch(
  tickets: PortableTicketRow[],
  query: string,
  dailyNumbers: Map<string, number>,
  timeZone: string,
) {
  return tickets.filter((ticket) =>
    ticketMatchesSearch(
      ticket,
      query,
      dailyNumbers.get(ticket.id) ?? 0,
      timeZone,
    ),
  );
}

function sortTicketsForWorkLog(tickets: PortableTicketRow[]) {
  return [...tickets].sort(
    (left, right) =>
      new Date(right.openedAt).getTime() - new Date(left.openedAt).getTime() ||
      right.ticketSequence - left.ticketSequence,
  );
}

function PortableDailyWorkLog({
  canEdit,
  dailyNumbers,
  isBusinessDateLocked,
  returnTo,
  selectedDateCompactLabel,
  services,
  staff,
  tickets,
  timeZone,
}: {
  canEdit: boolean;
  dailyNumbers: Map<string, number>;
  isBusinessDateLocked: boolean;
  returnTo: string;
  selectedDateCompactLabel: string;
  selectedDateLabel: string;
  services: Array<{ id: string; name: string }>;
  staff: Array<{ display_name: string; id: string }>;
  tickets: PortableTicketRow[];
  timeZone: string;
}) {
  if (tickets.length === 0) {
    return (
      <section className="mt-6">
        <div className="rounded border border-dashed border-zinc-300 bg-zinc-50 p-6">
          <h2 className="text-lg font-semibold text-zinc-950">
            <WorkspaceText text="No POS work log for this date." />
          </h2>
        </div>
      </section>
    );
  }

  return (
    <div className="mt-1">
      <section>
        <div className="bg-white">
          {tickets.map((ticket) => (
            <div key={ticket.id}><DailyPosTicketCard
              actions={{
                correctClosedTicket: correctPortableClosedPosTicketInline,
              }}
              headerActions={<PortableReceiptPrintActions ticket={ticket} iconOnly />}
              businessDateCompactLabel={selectedDateCompactLabel}
              canApplyFinancialCorrection={false}
              canEdit={canEdit}
              dailyNumber={dailyNumbers.get(ticket.id) ?? 0}
              isBusinessDateLocked={isBusinessDateLocked}
              key={ticket.id}
              requireServiceForActiveLines={false}
              returnTo={returnTo}
              services={services}
              staff={staff}
              ticket={toEditableTicket(ticket, services)}
              timeZone={timeZone}
            />
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

export function PortableTicketClient({ initialData, searchQuery, error, followToday = true }: {
  initialData: Awaited<ReturnType<typeof getPortableTicketData>>; searchQuery: string; error?: string; followToday?: boolean;
}) {
  const [query, setQuery] = useState(searchQuery);
  const pathname=usePathname();
  const panelVisible=pathname==="/pos/portable/ticket";
  const workspace=usePortableWorkspaceState();
  const scope=workspace?.scope;
  // A new server snapshot must replace the retained client snapshot immediately.
  const [live, setLive] = useState<{ base: typeof initialData; data: typeof initialData } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const selectedDate = followToday && workspace?.businessDate ? workspace.businessDate : initialData.date;
  const snapshot = live?.base === initialData ? live.data : initialData;
  const data = snapshot.date === selectedDate ? snapshot : { ...snapshot, date: selectedDate, tickets: [], canEdit: false };
  const waitingForDate = snapshot.date !== selectedDate;
  useEffect(() => {
    let active = true, busy = false, again = false;
    const refresh = async () => {
      if (!active || !panelVisible || document.visibilityState!=="visible") return;
      if (!navigator.onLine) { setLoadError(selectedDate); return; }
      if (busy) { again = true; return; }
      busy = true;
      try {
        const response = await fetch('/api/pos/portable/tickets?date=' + encodeURIComponent(selectedDate), { cache: 'no-store', signal: AbortSignal.timeout(20000) });
        if (!response.ok) throw new Error("Unable to load tickets");
        const next = await response.json();
        if (next.setupMessage || next.date !== selectedDate || !Array.isArray(next.tickets)) throw new Error("Unable to load tickets");
        if (active) { setLive({ base: initialData, data: next }); setLoadError(null); }
      }
      catch { if (active) setLoadError(selectedDate); }
      finally { busy = false; if (again && active) { again = false; void refresh(); } }
    };
    const unsubscribe=scope?subscribePosChanges(scope.split(":")[0],change=>{if(change.resource==="tickets")void refresh();}):()=>{};

    const onChange = () => { void refresh(); };
    window.addEventListener(PORTABLE_OPERATIONS_CHANGED, onChange);
    window.addEventListener('online', onChange);
    window.addEventListener('focus', onChange);
    window.addEventListener('pageshow', onChange);
    document.addEventListener("visibilitychange",onChange);
    void refresh();
    return () => { active = false; unsubscribe(); document.removeEventListener("visibilitychange",onChange); window.removeEventListener(PORTABLE_OPERATIONS_CHANGED, onChange); window.removeEventListener('online', onChange); window.removeEventListener('focus', onChange); window.removeEventListener('pageshow', onChange); };
  }, [selectedDate, scope, panelVisible, initialData, retry]);
  const selectedDateLabel = formatLocalDateHeader(data.date, data.timezone);
  const selectedDateCompactLabel = formatLocalDateCompact(
    data.date,
    data.timezone,
  );
  const returnTo = getPortableTicketFilterHref({
    date: data.date,
    q: query,
  });
  const dailyNumbers = buildDailyTicketNumbers(data.tickets);
  const visibleTickets = sortTicketsForWorkLog(
    filterTicketsBySearch(
      data.tickets,
      query,
      dailyNumbers,
      data.timezone,
    ),
  );

  return (
    <section
      className="h-full overflow-auto py-3 text-zinc-950 sm:px-6"
      data-portable-pos-page="ticket"
    >
      <main className="mx-auto w-full max-w-7xl">
        <TicketFilters date={selectedDate} query={query} onQueryChange={setQuery} />

        {loadError === selectedDate ? <p role="alert" className="px-4 py-2 text-sm text-red-800">
          <WorkspaceText text="Unable to load tickets. Please try again." />{" "}
          <button type="button" className="min-h-11 underline" onClick={() => setRetry(value => value + 1)}><WorkspaceText text="Retry" /></button>
        </p> : waitingForDate ? <p role="status" className="px-4 py-2 text-sm"><WorkspaceText text="Loading tickets…" /></p> : null}

        {data.setupMessage ? (
          <p className="mt-4 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            <WorkspaceText text={data.setupMessage} />
          </p>
        ) : null}

        {error ? (
          <p className="mt-4 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
            <WorkspaceText text={error} />
          </p>
        ) : null}

        <PortableLocalTickets serverIds={data.tickets.map(ticket => ticket.id)} date={data.date} timezone={data.timezone} query={query} />
        {!waitingForDate ? <PortableDailyWorkLog
          canEdit={data.canEdit}
          dailyNumbers={dailyNumbers}
          isBusinessDateLocked={data.isBusinessDateLocked}
          returnTo={returnTo}
          selectedDateCompactLabel={selectedDateCompactLabel}
          selectedDateLabel={selectedDateLabel}
          services={data.services}
          staff={data.staff}
          tickets={visibleTickets}
          timeZone={data.timezone}
        /> : null}
      </main>
    </section>
  );
}

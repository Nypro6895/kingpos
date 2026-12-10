"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { VisitRewards } from "@/components/rewardlumi/visit-rewards";
import { rewardTransport } from "@/lib/rewardlumi-client";
import type { RewardView } from "@/types/rewardlumi";
import {
  GiftPosControl,
  type GiftCheckout,
} from "@/components/gift-card/pos-gift-card";
import type { GiftReply } from "@/types/gift-card";
import { useNativeDialogNavigation } from "@/components/overlay-dismissal";
import { useTransientOverlay } from "@/components/overlay-dismissal";
import { useOverlayViewport } from "@/components/use-overlay-viewport";
import { subscribePosChanges } from "@/lib/pos-workspace-sync";
import {
  cancelPosHeldTicket,
  loadServiceRelay,
  submitServiceRelay,
  saveServiceRelayAtDesk,
  notifyPersonalReady,
} from "./actions";
import { WorkspaceText } from "@/components/workspace-language";
import type { ScanDeskLine } from "@/types/staff-scan";
import { validScanLines } from "@/lib/staff-scan";
import type { RelayTicket, RelayWorkspace } from "@/types/service-relay";
import { SharedDraftPicker, type SharedDraftRow } from "@/app/pos/portable/shared-draft-picker";
import styles from "./service-relay.module.css";
const money = (amount: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(
    amount,
  );
type Submit = typeof submitServiceRelay;
type Save = typeof saveServiceRelayAtDesk;
type Notify = typeof notifyPersonalReady;
const defaultLoad = () => loadServiceRelay(true);
export function DeskRelay({
  salonId,
  onOpen,
  embedded = false,
  draftsOnly = false,
  timezone,
  load = defaultLoad,
  submit = submitServiceRelay,
  save = saveServiceRelayAtDesk,
  notify = notifyPersonalReady,
  cancel = cancelPosHeldTicket,
}: {
  salonId: string;
  onOpen?: (ticket: RelayTicket) => Promise<unknown>;
  embedded?: boolean;
  draftsOnly?: boolean;
  timezone?: string;
  load?: () => Promise<{ data?: RelayWorkspace; error?: string }>;
  submit?: Submit;
  save?: Save;
  notify?: Notify;
  cancel?: typeof cancelPosHeldTicket;
}) {
  const [data, setData] = useState<RelayWorkspace | null>(null),
    [open, setOpen] = useState(false),
    [error, setError] = useState("");
  useTransientOverlay(() => setOpen(false), open);
  const [selected, setSelected] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const deletePending = useRef(false);
  const [cancelling, setCancelling] = useState(false);
  const loading = useRef(false);
  const draftPickerMode = embedded && draftsOnly && Boolean(onOpen);
  const dialog = useRef<HTMLDialogElement>(null);
  useOverlayViewport(dialog, open);
  useNativeDialogNavigation(dialog);
  useEffect(() => {
    if (open && dialog.current && !dialog.current.open)
      dialog.current.showModal();
  }, [open]);
  const refresh = useCallback(async () => {
    if (loading.current) return;
    loading.current = true;
    try {
      const result = await load();
      if (result.data) {
        setData(result.data);
        setError("");
      } else setError(result.error ?? "Could not refresh tickets.");
    } catch {
      setError("Reconnect to refresh service tickets.");
    } finally {
      loading.current = false;
    }
  }, [load]);
  useEffect(() => {
    const timer = draftPickerMode ? null : setTimeout(() => {
      void refresh();
    }, 0);
    const unsubscribe = subscribePosChanges(salonId, (change) => {
      if (["staff", "waiting", "tickets"].includes(change.resource))
        void refresh();
    });
    return () => {
      if (timer) clearTimeout(timer);
      unsubscribe();
    };
  }, [salonId, refresh, draftPickerMode]);
  useEffect(() => {
    if (!data?.installed || draftPickerMode) return;
    const timer = setInterval(() => {
      if (navigator.onLine && document.visibilityState === "visible")
        void refresh();
    }, 15000);
    return () => clearInterval(timer);
  }, [data?.installed, refresh, draftPickerMode]);
  if (embedded && draftsOnly && onOpen) {
    const row = (ticket: RelayTicket): SharedDraftRow<RelayTicket> => {
      const dates = ticket as RelayTicket & { updatedAt?: string; savedAt?: string; createdAt?: string };
      return {
        id: ticket.visitId, revision: ticket.revision, number: ticket.queueNumber,
        customerName: ticket.customerName,
        label: ticket.lines.length
          ? ticket.lines.map(line => `${line.serviceName} · ${line.staffName}`).join(" / ")
          : ticket.requestedServices.map(service => service.name).join(" · ") || "Services not selected",
        detail: ticket.lines.length ? `Estimated ${money(Math.max(0, ticket.lines.reduce((sum, line) => sum + line.amount, 0) - (ticket.draftDiscount ?? 0)) + (ticket.draftTip ?? 0))}` : "Not priced",
        // Legacy responses may have no timestamp. Never invent a save time.
        updatedAt: dates.updatedAt ?? dates.savedAt ?? dates.createdAt ?? "",
        value: ticket,
      };
    };
    return <SharedDraftPicker<RelayTicket>
      timezone={timezone}
      rows={data?.tickets.map(row)}
      load={async () => {
        const result = await load();
        if (!result.data || result.error) throw new Error(result.error ?? "Could not refresh saved tickets.");
        setData(result.data);
        return result.data.tickets.map(row);
      }}
      open={async draft => { if (!draft.value) return false; return await onOpen(draft.value) !== false; }}
      remove={async draft => {
        const result = await cancel({ visitId: draft.id, revision: draft.revision });
        if (result.error || !result.ok) throw new Error(result.error ?? "Could not remove saved ticket.");
        return true;
      }}
    />;
  }
  if (!data?.installed)
    return embedded && data ? (
      <p>
        <WorkspaceText text="No held tickets" />
      </p>
    ) : error ? (
      <p role="alert">{error}</p>
    ) : null;
  if (embedded)
    return (
      <section className={styles.panel} aria-label="Phone and POS held tickets">
        <h2>
          <WorkspaceText text="Phone & POS tickets" />
        </h2>
        {error && <p role="alert">{error}</p>}
        <div className={styles.heldList}>
          {data.tickets.map((ticket) => (
            <div key={ticket.visitId}>
              <button
                type="button"
                className={styles.heldRow}
                disabled={deleting !== null}
                aria-expanded={selected === ticket.visitId}
                onClick={() => {
                  if (onOpen) {
                    void onOpen(ticket).catch(() =>
                      setError("Could not open this held ticket."),
                    );
                  } else
                    setSelected((current) =>
                      current === ticket.visitId ? null : ticket.visitId,
                    );
                }}
              >
                <span>
                  {ticket.customerName} Â· #{ticket.queueNumber}
                  <small>
                    <WorkspaceText
                      text={
                        ticket.status === "checkout"
                          ? "Waiting for POS payment"
                          : ticket.status === "in_service"
                            ? "In service Â· Stand by"
                            : "Waiting"
                      }
                    />
                  </small>
                  <small>
                    {ticket.lines.length
                      ? [
                          ...new Set(
                            ticket.lines.map(
                              (l) => `${l.serviceName} Â· ${l.staffName}`,
                            ),
                          ),
                        ].join(" / ")
                      : ticket.requestedServices
                          .map((s) => s.name)
                          .join(" Â· ") || "Services not selected"}
                  </small>
                </span>
                <strong>
                  {ticket.lines.length
                    ? money(
                        ticket.lines.reduce(
                          (sum, line) => sum + line.amount,
                          0,
                        ),
                      )
                    : "Not priced"}
                </strong>
              </button>
              <button type="button" disabled={deleting !== null} className="min-h-11 rounded-lg border border-red-200 px-3 text-red-700"
                aria-label={`Delete saved ticket ${ticket.customerName}`}
                onClick={() => setDeleting(ticket.visitId)}><WorkspaceText text="Delete" /></button>
              {deleting === ticket.visitId && <div role="alertdialog" aria-label="Delete saved ticket?" className="rounded-lg border border-red-200 p-3">
                <p><WorkspaceText text="Cancel this unpaid ticket for all registers? Service history will be kept. This cannot be undone." /></p>
                <button type="button" disabled={cancelling} className="min-h-11 px-3" onClick={() => { if (!deletePending.current) setDeleting(null); }}><WorkspaceText text="Keep ticket" /></button>
                <button type="button" disabled={cancelling} className="min-h-11 px-3 text-red-700" onClick={async () => {
                  if (deletePending.current) return;
                  deletePending.current = true; setCancelling(true); setError("");
                  try {
                    const result = await cancel({ visitId: ticket.visitId, revision: ticket.revision });
                    if (result.error || !result.ok) { setError(result.error ?? "Could not delete saved ticket."); return; }
                    setDeleting(null); await refresh();
                  } catch { setError("Could not delete saved ticket. Reconnect and try again."); }
                  finally { deletePending.current = false; setCancelling(false); }
                }}><WorkspaceText text="Delete ticket" /></button>
              </div>}
              {!onOpen && selected === ticket.visitId && (
                <DeskTicket
                  ticket={ticket}
                  workspace={data}
                  submit={submit}
                  save={save}
                  notify={notify}
                  onSubmitted={refresh}
                />
              )}
            </div>
          ))}
        </div>
        {!data.tickets.length && (
          <p className={styles.muted}>
            <WorkspaceText text="No held tickets" />
          </p>
        )}
      </section>
    );
  const ready = data.tickets.filter((t) => t.status === "checkout").length;
  return (
    <section
      className={styles.panel}
      style={{ margin: 0, padding: 0, border: 0 }}
    >
      <button className={styles.deskButton} onClick={() => setOpen(true)}>
        Service tickets Â· {data.tickets.length} open
        {ready ? ` Â· ${ready} ready` : ""}
      </button>
      {open && (
        <dialog
          ref={dialog}
          onCancel={() => setOpen(false)}
          aria-label="Service tickets"
          className={styles.drawer}
        >
          <section className={styles.drawerContent}>
            <div className={styles.header}>
              <h2>Service tickets</h2>
              <button onClick={() => setOpen(false)}>Close</button>
            </div>
            <p className={styles.muted}>
              Staff send services and prices here. Submit confirms payment
              collected.
            </p>
            {error && <p role="alert">{error}</p>}
            <div className={styles.cards}>
              {data.tickets.map((ticket) => (
                <DeskTicket
                  key={ticket.visitId}
                  ticket={ticket}
                  workspace={data}
                  submit={submit}
                  save={save}
                  notify={notify}
                  onSubmitted={refresh}
                />
              ))}
            </div>
            {!data.tickets.length && <p>No customers waiting.</p>}
          </section>
        </dialog>
      )}
    </section>
  );
}
function DeskTicket({
  ticket,
  workspace,
  submit,
  save,
  notify,
  onSubmitted,
}: {
  ticket: RelayTicket;
  workspace: RelayWorkspace;
  submit: Submit;
  save: Save;
  notify: Notify;
  onSubmitted: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [tip, setTip] = useState(String(ticket.draftTip || "")),
    [discount, setDiscount] = useState(String(ticket.draftDiscount || ""));
  const [editing, setEditing] = useState(false);
  const pending = useRef(false);
  const [reward, setReward] = useState<RewardView | null>(null);
  const giftCheckout = useRef<GiftCheckout>(() => Promise.resolve(null));
  const registerGift = useCallback((fn: GiftCheckout) => {
    giftCheckout.current = fn;
  }, []);
  const rewardApi = useMemo(() => rewardTransport("pos"), []);
  const visitTransport = useMemo(
    () => async (op: string, args?: Record<string, unknown>) =>
      op === "quote"
        ? rewardApi("relay", {
            visitId: ticket.visitId,
            expected: ticket.revision,
            innerOp: "quote",
            tip: Number(tip),
            discount: Number(discount),
          })
        : rewardApi(op, args),
    [rewardApi, ticket.visitId, ticket.revision, tip, discount],
  );
  const giftTransport = useMemo(
    () => async (op: string, args?: Record<string, unknown>) =>
      (await rewardApi("relay", {
        visitId: ticket.visitId,
        expected: ticket.revision,
        innerOp: op,
        innerArgs: args,
        tip: Number(tip),
        discount: Number(discount),
      })) as GiftReply,
    [rewardApi, ticket.visitId, ticket.revision, tip, discount],
  );
  return (
    <article className={`${styles.panel} ${styles.card}`}>
      <div className={styles.header}>
        <h3>
          {ticket.customerName} Â· #{ticket.queueNumber}
        </h3>
        <span className={styles.badge}>
          {ticket.status === "checkout"
            ? "Ready to pay"
            : ticket.status === "in_service"
              ? "In service"
              : "Waiting"}
        </span>
      </div>
      {ticket.offers
        .filter((o) => o.status !== "done")
        .map((o) => (
          <p key={o.id}>
            {o.staffName} Â· {o.serviceName} Â·{" "}
            {o.status === "working" ? "Working" : "Awaiting response"}
          </p>
        ))}
      {ticket.canNotifyReady && (
        <ReadyCustomer
          ticket={ticket}
          workspace={workspace}
          notify={notify}
          onNotified={onSubmitted}
        />
      )}
      <table className={styles.rows}>
        <tbody>
          {ticket.lines.map((l) => (
            <tr key={l.id}>
              <td>
                {l.serviceName}
                <br />
                <small>{l.staffName}</small>
              </td>
              <td>{money(l.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!editing && (
        <button type="button" disabled={busy} onClick={() => setEditing(true)}>
          Edit services & amounts
        </button>
      )}
      {editing && (
        <DeskServiceEditor
          key={ticket.visitId}
          ticket={ticket}
          workspace={workspace}
          save={save}
          onClose={() => setEditing(false)}
          onSaved={async () => {
            setEditing(false);
            await onSubmitted();
          }}
        />
      )}
      {(ticket.status === "checkout" ||
        (ticket.scanMode && ticket.lines.length > 0)) && (
        <div className={styles.adjustments}>
          <label>
            Tip
            <input
              disabled={busy}
              inputMode="decimal"
              value={tip}
              onChange={(e) => {
                if (/^\d*(\.\d{0,2})?$/.test(e.target.value))
                  setTip(e.target.value);
              }}
            />
          </label>
          <label>
            Discount
            <input
              disabled={busy}
              inputMode="decimal"
              value={discount}
              onChange={(e) => {
                if (/^\d*(\.\d{0,2})?$/.test(e.target.value))
                  setDiscount(e.target.value);
              }}
            />
          </label>
        </div>
      )}
      <VisitRewards
        scope="pos"
        visitId={ticket.visitId}
        receipt={{ revision: ticket.revision, tip, discount }}
        transport={visitTransport}
        onChange={setReward}
      />
      <GiftPosControl
        token={ticket.visitId}
        receipt={{
          revision: ticket.revision,
          tip,
          discount,
          reward: reward?.request?.revision,
        }}
        transport={giftTransport}
        onCheckout={registerGift}
      />
      <p className={styles.total}>
        {money(
          Math.max(
            0,
            ticket.lines.reduce((sum, l) => sum + l.amount, 0) -
              Number(discount) -
              (reward?.request?.status === "confirmed"
                ? reward.request.valueCents / 100
                : 0),
          ) + Number(tip),
        )}
      </p>
      {(ticket.status === "checkout" ||
        (ticket.scanMode && ticket.lines.length > 0)) && (
        <button
          className={styles.primary}
          disabled={busy || editing}
          onClick={async () => {
            if (pending.current) return;
            pending.current = true;
            setBusy(true);
            setError("");
            try {
              const gift = await giftCheckout.current();
              if (gift?.ticketId) {
                await onSubmitted();
                return;
              }
              const result = await submit({
                visitId: ticket.visitId,
                revision: ticket.revision,
                tip: Number(tip),
                discount: Number(discount),
                rewardQuote:
                  reward?.request?.status === "confirmed"
                    ? reward.request.quote
                    : null,
              });
              if (result.error) {
                setError(result.error);
                await onSubmitted();
              } else await onSubmitted();
            } catch {
              setError(
                "Connection interrupted. Refresh this ticket before retrying Submit.",
              );
            } finally {
              pending.current = false;
              setBusy(false);
            }
          }}
        >
          {busy ? "Submittingâ€¦" : "Payment collected Â· Submit"}
        </button>
      )}
      {error && (
        <p role="alert" className={styles.notice}>
          {error}
        </p>
      )}
    </article>
  );
}

function ReadyCustomer({
  ticket,
  workspace,
  notify,
  onNotified,
}: {
  ticket: RelayTicket;
  workspace: RelayWorkspace;
  notify: Notify;
  onNotified: () => Promise<void>;
}) {
  const [staffId, setStaffId] = useState("");
  const [chair, setChair] = useState(""),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  const request = useRef<string | null>(null),
    pending = useRef(false);
  return (
    <section aria-label="Notify customer Ready">
      <div className={styles.adjustments}>
        <label>
          <WorkspaceText text="Staff" />
          <select
            aria-label="Ready staff"
            disabled={busy}
            value={staffId}
            onChange={(event) => {
              request.current = null;
              setStaffId(event.target.value);
            }}
          >
            <option value="">â€”</option>
            {workspace.staff?.map((member) => (
              <option key={member.id} value={member.id}>
                {member.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          <WorkspaceText text="Chair" />
          <input
            aria-label="Ready chair"
            disabled={busy}
            maxLength={40}
            value={chair}
            onChange={(event) => {
              request.current = null;
              setChair(event.target.value);
            }}
          />
        </label>
      </div>
      <div className={styles.actions}>
        <button
          type="button"
          className={styles.primary}
          disabled={busy}
          onClick={async () => {
            if (pending.current) return;
            pending.current = true;
            setBusy(true);
            setMessage("");
            request.current ??= crypto.randomUUID();
            try {
              const result = await notify({
                visitId: ticket.visitId,
                staffId: staffId || null,
                chair,
                requestId: request.current,
              });
              setMessage(result.error ?? "Ready sent.");
              if (!result.error) await onNotified();
            } catch {
              setMessage(
                "Connection interrupted. Retry Ready; the request will not be duplicated.",
              );
            } finally {
              pending.current = false;
              setBusy(false);
            }
          }}
        >
          <WorkspaceText text={busy ? "Sendingâ€¦" : "Notify Ready"} />
        </button>
      </div>
      {message && (
        <p role="status">
          <WorkspaceText text={message} />
        </p>
      )}
    </section>
  );
}

function DeskServiceEditor({
  ticket,
  workspace,
  save,
  onClose,
  onSaved,
}: {
  ticket: RelayTicket;
  workspace: RelayWorkspace;
  save: Save;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [revision] = useState(ticket.revision);
  const [lines, setLines] = useState<ScanDeskLine[]>(() =>
    ticket.lines.map((line) => ({
      id: line.id,
      staffId: line.staffId,
      serviceId: line.serviceId,
      amount: String(line.amount),
    })),
  );
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const pending = useRef(false);
  const staff =
    workspace.staff ??
    ticket.offers.map((offer) => ({
      id: offer.staffId,
      name: offer.staffName,
    }));
  return (
    <section aria-label="POS service editor">
      <p className={styles.muted}>
        POS can finish this work even when the staff phone is offline.
      </p>
      {lines.map((line, index) => (
        <div className={styles.card} key={line.id}>
          <label>
            Staff
            <select
              aria-label={`Staff ${index + 1}`}
              disabled={busy}
              value={line.staffId}
              onChange={(event) =>
                setLines((rows) =>
                  rows.map((row) =>
                    row.id === line.id
                      ? { ...row, staffId: event.target.value }
                      : row,
                  ),
                )
              }
            >
              {staff.map((member) => (
                <option key={member.id} value={member.id}>
                  {member.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Service
            <select
              aria-label={`Service ${index + 1}`}
              disabled={busy}
              value={line.serviceId}
              onChange={(event) =>
                setLines((rows) =>
                  rows.map((row) =>
                    row.id === line.id
                      ? { ...row, serviceId: event.target.value }
                      : row,
                  ),
                )
              }
            >
              <option value="">Choose service</option>
              {workspace.services.map((service) => (
                <option key={service.id} value={service.id}>
                  {service.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Amount
            <input
              aria-label={`POS amount ${index + 1}`}
              disabled={busy}
              inputMode="decimal"
              value={line.amount}
              onChange={(event) => {
                if (/^\d*(\.\d{0,2})?$/.test(event.target.value))
                  setLines((rows) =>
                    rows.map((row) =>
                      row.id === line.id
                        ? { ...row, amount: event.target.value }
                        : row,
                    ),
                  );
              }}
            />
          </label>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              setLines((rows) => rows.filter((row) => row.id !== line.id))
            }
          >
            Remove service
          </button>
        </div>
      ))}
      <div className={styles.actions}>
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            setLines((rows) => [
              ...rows,
              {
                id: crypto.randomUUID(),
                serviceId:
                  ticket.requestedServices[0]?.id ??
                  workspace.services[0]?.id ??
                  "",
                staffId:
                  ticket.offers.find((offer) => offer.status === "working")
                    ?.staffId ??
                  staff[0]?.id ??
                  "",
                amount: "",
              },
            ])
          }
        >
          + Service
        </button>
        <button type="button" disabled={busy} onClick={onClose}>
          Cancel edit
        </button>
        <button
          type="button"
          className={styles.primary}
          disabled={
            busy ||
            revision !== ticket.revision ||
            !validScanLines(lines) ||
            lines.some((line) => !line.staffId)
          }
          onClick={async () => {
            if (pending.current) return;
            pending.current = true;
            setBusy(true);
            setError("");
            try {
              const result = await save({
                visitId: ticket.visitId,
                revision,
                lines,
              });
              if (result.error) setError(result.error);
              else await onSaved();
            } catch {
              setError(
                "Reconnect and refresh before retrying. Your edits are kept.",
              );
            } finally {
              pending.current = false;
              setBusy(false);
            }
          }}
        >
          <WorkspaceText text="Save ticket" />
        </button>
      </div>
      {revision !== ticket.revision && (
        <p role="alert">
          Ticket changed. Close this editor and reopen it to use the latest
          values.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

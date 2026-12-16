"use client";
import { desktopDevice } from "./portable-device-storage";
import { appLocalRequestId } from "./app-local-host";
import { validWorkstationPreview, workstationRevision, type WorkstationIntent, type WorkstationPreview } from "./portable-workstation-protocol";
import type { LocalReceiptPreview } from "./pos-local-display";
import type { StaffReceiptCallbacks, PairedDisplayTransport } from "./portable-workstation-client";

/** Native IPC is confined by main to this POS generation and its single local
 * Customer window. Staff's existing durable callbacks still precede the ack. */
export function connectDesktopStaffReceipt(callbacks: StaffReceiptCallbacks, scope?: string, generation?: string) {
  const receipt = desktopDevice()?.receipt;
  if (!receipt || !scope || !generation) return null;
  let latest: LocalReceiptPreview | null = null, wire: { source: LocalReceiptPreview; revision: string } | null = null, closed = false, publication = 0;
  const publish = (value: LocalReceiptPreview) => {
    const serial = ++publication;
    void workstationRevision(value.revision).then(async revision => {
      if (closed || serial !== publication) return;
      const { token: _token, ...payload } = value.payload; void _token;
      const preview: WorkstationPreview = { ...value, revision, payload, busy: callbacks.state?.().busy ?? false };
      wire = { source: value, revision };
      await receipt.publish(scope, generation, preview);
    }).catch(() => {});
  };
  const unsubscribeState = desktopDevice()?.session?.onState(state => { if (!closed && latest && !state.locked && state.scope === scope && state.generation === generation) publish(latest); });
  const requests = new Map<string, Promise<boolean>>();
  const unsubscribe = receipt.onIntent(intent => {
    let action = requests.get(intent.id);
    if (!action) {
      action = Promise.resolve().then(async () => {
        const current = wire?.source;
        if (closed || !current || intent.cartId !== current.cartId || intent.revision !== wire?.revision) return false;
        const localIntent = { ...intent, revision: current.revision };
        if (intent.kind === "dismiss" && current.completedAt) { callbacks.dismissCompleted(intent.cartId); return true; }
        if (current.completedAt) return false;
        if (localIntent.kind === "tip" && Number.isFinite(localIntent.amount) && localIntent.amount >= 0 && localIntent.amount <= 100000) return callbacks.tip(localIntent) === true;
        if (localIntent.kind === "customer" && localIntent.customer && typeof localIntent.customer.name === "string") return await callbacks.customer(localIntent) === true;
        return false;
      }).catch(() => false);
      requests.set(intent.id, action);
      if (requests.size > 256) requests.delete(requests.keys().next().value!);
    }
    void action.then(accepted => receipt.ack(intent.id, accepted && !closed)).catch(() => {});
  });
  return { publish(value: LocalReceiptPreview) {
    latest = value;
    publish(value);
  }, close() { closed = true; latest = null; wire = null; publication++; unsubscribe(); unsubscribeState?.(); } };
}

/** Local receipt and tip stay usable without a network roundtrip. Business
 * commands (gift/reward/check-in/payment) retain the server's Customer checks. */
export function withDesktopCustomerReceipt(cloud: PairedDisplayTransport, id: string, onPermission?: (allowed: boolean, reason?: "another-window" | "view-only" | "reconnecting") => void): PairedDisplayTransport {
  const bridge = typeof window === "undefined" ? undefined : window.kingposDisplay?.receipt;
  const session = typeof window === "undefined" ? undefined : window.kingposDisplay?.session;
  if (!bridge || !session) return cloud;
  let preview: LocalReceiptPreview | null = null, retired = false;
  const listeners = new Set<() => void>();
  const usable = () => { const state = session.state(); return !retired && state?.locked === false && state.customer?.workstationId === id; };
  async function intent(kind: "tip" | "customer" | "dismiss", value: LocalReceiptPreview, extra = {}) {
    if (!usable() || !preview || value.cartId !== preview.cartId || value.revision !== preview.revision) return false;
    try { return (await bridge!.intent({ kind, id: appLocalRequestId(), cartId: value.cartId, revision: value.revision, ...extra } as WorkstationIntent)).accepted === true; } catch { return false; }
  }
  return { ...cloud,
    subscribe(receive, status) {
      retired = false;
      const accept = (value: WorkstationPreview | null) => {
        if (!usable()) { preview = null; receive(null); return; }
        if (!value || !validWorkstationPreview(value)) return;
        preview = { ...value, payload: { ...value.payload, token: "workstation:" + id } };
        receive(preview); onPermission?.(true); status?.("connected"); for (const listener of listeners) listener();
      };
      const unsubscribe = bridge.onPreview(accept);
      const unsubscribeState = session.onState(() => { if (!usable()) { preview = null; receive(null); onPermission?.(false, "reconnecting"); } });
      void bridge.snapshot().then(accept).catch(() => {});
      const unsubscribeCloud = cloud.subscribe(value => { if (!preview && value) receive(value); }, next => { if (!preview) status?.(next); });
      if (usable()) onPermission?.(true);
      return () => { retired = true; preview = null; unsubscribe(); unsubscribeState(); unsubscribeCloud(); };
    },
    tip: (value, amount) => intent("tip", value, { amount }),
    customer: (value, customer) => intent("customer", value, { customer }),
    dismiss(value) { void intent("dismiss", value); },
    getScopeKey: () => preview ? JSON.stringify([preview.cartId, preview.revision, preview.payload.customer?.id, preview.payload.customer?.visitId]) : cloud.getScopeKey(),
    subscribeBenefits(listener) { listeners.add(listener); const unsubscribe = cloud.subscribeBenefits(listener); return () => { listeners.delete(listener); unsubscribe(); }; },
  };
}

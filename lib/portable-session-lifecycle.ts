/** Portable authority changes belong to one ID generation, never the Owner app. */
export const PORTABLE_SESSION_LOST = "reylumi:portable-session-lost";
export const PORTABLE_WINDOW_OWNERSHIP = "reylumi:portable-window-ownership";
export const PORTABLE_DRAFT_READMISSION = "reylumi:portable-draft-readmission";
export function signalPortableDraftReadmission(ownershipScope: string) {
  window.dispatchEvent(new CustomEvent(PORTABLE_DRAFT_READMISSION, { detail: { ownershipScope } }));
}
const windowOwnership = new Map<string, boolean>();
export function portableWindowPaused(ownershipScope: string) { return windowOwnership.get(ownershipScope) === false; }
export function recordPortableWindowOwnership(ownershipScope: string, owned: boolean) {
  if (windowOwnership.get(ownershipScope) === owned) return;
  windowOwnership.set(ownershipScope, owned);
  window.dispatchEvent(new CustomEvent(PORTABLE_WINDOW_OWNERSHIP, { detail: { ownershipScope, owned } }));
}
export type PortableSessionLoss = { scope: string; generation?: string; reason: "revoked" | "update-required" };
export function portableSessionIdentity(scope: string, generation?: string, deviceId?: string) {
  return JSON.stringify([scope, generation ?? null, deviceId ?? null]);
}
export function signalPortableSessionLoss(loss: PortableSessionLoss) {
  window.dispatchEvent(new CustomEvent(PORTABLE_SESSION_LOST, { detail: loss }));
}

/** A mounted editor whose passive effects are disconnected is not an empty POS. */
export function checkpointPortableSession(scope: string, generation?: string) {
  const written = new Set<string>();
  const value: { saved: boolean; busy: boolean; operationBusy: boolean; financialPending?: boolean } = { saved: true, busy: false, operationBusy: false };
  const detail = new Proxy(value, { set(target, field, next) { if (typeof field === "string") written.add(field); return Reflect.set(target, field, next); } });
  window.dispatchEvent(new CustomEvent("kingpos:desktop-flush", { detail }));
  const replied = ["saved", "busy", "operationBusy"].every(field => written.has(field));
  const editor = [...document.querySelectorAll<HTMLElement>("[data-portable-session-editor]")].some(element => element.dataset.portableSessionScope === scope && element.dataset.portableSessionGeneration === (generation ?? ""));
  const waitingForEditor = editor && !replied;
  return { saved: waitingForEditor ? false : value.saved, busy: value.busy || waitingForEditor, operationBusy: value.operationBusy, waitingForEditor, ...(typeof value.financialPending === "boolean" ? { financialPending: value.financialPending } : {}) };
}

/** Bound admission/read checks only. A timed-out POS mutation is never abandoned. */
export function boundedPortableRead<T>(read: Promise<T>, milliseconds = 15000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("The connection check timed out. Saved work has been kept.")), milliseconds);
    read.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

import type { PortableSyncFailureCode } from "./portable-counter-attention";
export type PortableDraftStatus = { pending: boolean; attention: boolean; message?: string; code?: PortableSyncFailureCode };
/** Session memory is keyed by the same salon/POS identity as the durable outbox. */
export const portableDraftStates = new Map<string, PortableDraftStatus>();
export const PORTABLE_DRAFT_STATE_CHANGED = "kingpos:draft-state";
export const PORTABLE_DRAFT_RETRY = "kingpos:draft-retry";
export function retryPortableDraft(scope: string) { window.dispatchEvent(new CustomEvent(PORTABLE_DRAFT_RETRY, { detail: scope })); }

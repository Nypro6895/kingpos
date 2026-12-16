"use client";

import { getAppLocalHost, appLocalRequestId } from "@/lib/app-local-host";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import type { LocalReceiptPreview } from "@/lib/pos-local-display";
import type { PortableStaffSessionSnapshot, PortableWorkstationDescriptor, PortableWorkstationEnvelope, PortableWorkstationSession } from "@/types/portable-workstation";
import { validWorkstationPreview, workstationSignedBody, workstationRevision as encodeWorkstationRevision, type WorkstationAck, type WorkstationIntent, type WorkstationPreview } from "./portable-workstation-protocol";
import { verifyPortableWorkstationSignature } from "./portable-workstation-signature";
import { notifyPortableBenefitsChanged, subscribePortableBenefitsChanged } from "./portable-benefits-events";
import { PORTABLE_SESSION_CLIENT_PROTOCOL } from "./portable-session-protocol";
import { signalPortableSessionLoss, type PortableSessionLoss } from "./portable-session-lifecycle";
import { connectDesktopStaffReceipt, withDesktopCustomerReceipt } from "./portable-desktop-receipt";

export const PORTABLE_WORKSTATION_CHANGED = "kingpos:workstation-changed";
export type PortableWorkstationAction = Record<string, unknown>;
export type PortableCustomerSessionSnapshot = {workstationId:string;generation:number};
let clock: {server:number;monotonic:number}|null=null;
const monotonic=()=>typeof performance!=="undefined"?performance.now():Date.now();
export function workstationNow(){return clock?clock.server+Math.max(0,monotonic()-clock.monotonic):Date.now();}
function acceptClock(value:unknown){const stamp=(value as {serverNow?:number})?.serverNow;if(Number.isFinite(stamp))clock={server:stamp!,monotonic:monotonic()};}
let customerWindowId:string|undefined;
const retiredCustomerPairRequests=new Set<string>();
let customerRoleOperations=0;
export function portableCustomerRoleBusy(){return customerRoleOperations>0;}
function beginCustomerRoleOperation(){customerRoleOperations++;let finished=false;return()=>{if(!finished){finished=true;customerRoleOperations--;}};}
function withWindow(input?:PortableWorkstationAction){if(!input)return input;if(!["intent","customerAction","customerAdmission","releaseCustomerWindow","unpair"].includes(String(input.action)))return input;customerWindowId??=appLocalRequestId();return{...input,windowId:customerWindowId};}
export async function pendingCustomerPair(code:string){
 const create=()=>{
  const key='reylumi:pending-customer-pair:v2';
  const old=localStorage.getItem(key);
  if(old){try{const p=JSON.parse(old);if(p.code===code&&typeof p.requestId==='string'&&!retiredCustomerPairRequests.has(p.requestId)&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(p.requestId)&&/^[a-f0-9]{64}$/.test(p.secret))return p as {code:string;requestId:string;secret:string};}catch{/* Replace an invalid pending attempt. */}}
  const secret=Array.from(crypto.getRandomValues(new Uint8Array(32)),v=>v.toString(16).padStart(2,'0')).join('');
  const attempt={code,requestId:appLocalRequestId(),secret};localStorage.setItem(key,JSON.stringify(attempt));return attempt;
 };
 return typeof navigator!=='undefined'&&navigator.locks?navigator.locks.request('kingpos:pending-customer-pair',{signal:AbortSignal.timeout(10000)},create):create();
}
export function completeCustomerPair(){try{localStorage.removeItem('reylumi:pending-customer-pair:v2');}catch{/* The acknowledged HttpOnly enrollment already exists; cleanup must not turn success into a retry. */}}
/** Retire only this completed/rejected attempt; another tab may have started a newer pair. */
export async function discardPendingCustomerPair(requestId:string):Promise<void>{
 retiredCustomerPairRequests.add(requestId);
 const discard=()=>{
  const key='reylumi:pending-customer-pair:v2',raw=localStorage.getItem(key);
  if(raw&&JSON.parse(raw)?.requestId===requestId)localStorage.removeItem(key);
 };
 try{
  if(typeof navigator!=='undefined'&&navigator.locks)await navigator.locks.request('kingpos:pending-customer-pair',{signal:AbortSignal.timeout(2000)},discard);
  else discard();
 }catch{/* Best effort: cleanup must not turn acknowledged enrollment into a failed sign-in. */}
}
export async function workstationRequest<T = PortableWorkstationSession>(input?: PortableWorkstationAction, role?: "staff" | "customer", expectedCustomer?:PortableCustomerSessionSnapshot, expectedStaff?:PortableStaffSessionSnapshot): Promise<T> {
  input=withWindow(input);
  if(input&&['pair','pairCredentials'].includes(String(input.action)))input={...input,clientProtocol:PORTABLE_SESSION_CLIENT_PROTOCOL};
  if(input&&expectedCustomer)input={...input,expectedCustomer};
  if(input&&expectedStaff)input={...input,expectedStaff};
  const host = getAppLocalHost();
  if (host.isNative){const result=await host.command<T>("portable.workstation", { method: input ? "POST" : "GET", role, ...(input ? { input } : {}),...(expectedCustomer?{expectedCustomer}:{}),...(expectedStaff?{expectedStaff}:{}) });acceptClock(result);return result;}
  const query=!input?[...(role?['role='+role]:[]),...(expectedCustomer?['expectedWorkstationId='+encodeURIComponent(expectedCustomer.workstationId),'expectedGeneration='+expectedCustomer.generation]:[]),...(expectedStaff?['expectedKeyId='+encodeURIComponent(expectedStaff.keyId),'expectedStaffGeneration='+encodeURIComponent(expectedStaff.generation)]:[])].join('&'):'';
  const response = await fetch("/api/pos/workstation" + (query?'?'+query:''), { method: input ? "POST" : "GET", credentials: "same-origin", cache: "no-store",keepalive:input?.action==='releaseCustomerWindow'||input?.action==='ownExit', headers: input ? { "Content-Type": "application/json" } : undefined, ...(input ? { body: JSON.stringify(input) } : {}), signal: AbortSignal.timeout(15000) });
  const result = await response.json();
  // HTTP failures describe transport/enrollment errors. Successful customer
  // commands may return business steps such as profile_required or an account
  // choice; preserve those results so the existing display flow can handle them.
  if (!response.ok) throw Object.assign(new Error(result.error || "The POS connection could not be confirmed."), { status: response.status });
  acceptClock(result);
  return result as T;
}
export function workstationChanged() { window.dispatchEvent(new Event(PORTABLE_WORKSTATION_CHANGED)); }
export async function verifyWorkstationEnvelope(envelope: PortableWorkstationEnvelope, descriptor: PortableWorkstationDescriptor, now = workstationNow()): Promise<boolean> {
  if (!envelope || envelope.version !== 1 || envelope.workstationId !== descriptor.id || envelope.generation !== descriptor.generation ||
      !Number.isSafeInteger(envelope.sequence) || envelope.sequence < 0 ||
      !Number.isFinite(envelope.issuedAt) || !Number.isFinite(envelope.expiresAt) || envelope.issuedAt > now + 30000 || envelope.expiresAt < now || envelope.expiresAt - envelope.issuedAt > (envelope.kind === "preview" ? 86400000 : 300000) || typeof envelope.messageId !== "string") return false;
  try {
    return await verifyPortableWorkstationSignature(descriptor.verificationKey, envelope.signature, workstationSignedBody(envelope));
  } catch { return false; }
}
export async function workstationRevision(revision: string) {
  return encodeWorkstationRevision(revision);
}

export type WorkstationCallbacks = {
  role?: "staff" | "customer";
  authorityScope?: string;
  expectedCustomer?:PortableCustomerSessionSnapshot;
  expectedStaff?:PortableStaffSessionSnapshot;
  enrollmentLost?: (reason?:PortableSessionLoss["reason"]) => void;
  session?: (session: PortableWorkstationSession) => void;
  event?: (envelope: PortableWorkstationEnvelope) => void | Promise<void>;
  status?: (status: "connected" | "connecting" | "reconnecting" | "waiting") => void;
};
/** Full signed frames travel over realtime. HTTP is only admission/reconnect recovery. */
export function connectWorkstation(callbacks: WorkstationCallbacks) {
  let active = true, enrollmentLost = false, epoch = 0, descriptor: PortableWorkstationDescriptor | null = null;
  let customerSnapshot=callbacks.expectedCustomer?{...callbacks.expectedCustomer}:undefined;
  let staffSnapshot=callbacks.expectedStaff?{...callbacks.expectedStaff}:undefined;
  let channel: ReturnType<NonNullable<ReturnType<typeof createSupabaseBrowserClient>>["channel"]> | null = null;
  let chain = Promise.resolve(), retry: ReturnType<typeof setTimeout> | null = null;
  const seen = new Set<string>(), lastSequence = new Map<string, number>();
  const supabase = createSupabaseBrowserClient();
  const loseEnrollment = (reason:PortableSessionLoss["reason"]="revoked") => {
    if(enrollmentLost)return;
    enrollmentLost = true; epoch++; descriptor = null;
    if (retry) { clearTimeout(retry); retry = null; }
    if (channel && supabase) { void supabase.removeChannel(channel); channel = null; }
    callbacks.status?.("waiting"); callbacks.enrollmentLost?.(reason);
    if(callbacks.role==='staff'&&callbacks.authorityScope&&staffSnapshot)signalPortableSessionLoss({scope:callbacks.authorityScope,generation:staffSnapshot.generation,reason});
  };
  const acceptSession=(session:PortableWorkstationSession)=>{
    if(callbacks.role==='staff'){
      if(session.role!=='staff'||typeof session.idSession?.keyId!=='string'||typeof session.idSession.generation!=='string'){loseEnrollment();return false;}
      staffSnapshot??={...session.idSession};
      if(session.idSession.keyId!==staffSnapshot.keyId||session.idSession.generation!==staffSnapshot.generation){loseEnrollment();return false;}
      return true;
    }
    if(callbacks.role!=='customer')return true;
    if(session.role!=='customer'||!session.current){loseEnrollment();return false;}
    customerSnapshot??={workstationId:session.current.id,generation:session.current.generation};
    if(session.current.id!==customerSnapshot.workstationId||session.current.generation!==customerSnapshot.generation){loseEnrollment();return false;}
    return true;
  };
  const ingest = (envelope: PortableWorkstationEnvelope, expected: PortableWorkstationDescriptor, ticket: number) => {
    chain = chain.then(async () => {
      const identity = envelope?.kind + ":" + envelope?.messageId;
      if (!active || ticket !== epoch || descriptor !== expected || seen.has(identity) || !(await verifyWorkstationEnvelope(envelope, expected))) return;
      if (!active || ticket !== epoch) return;
      const sequence = envelope.sequence;
      if (sequence <= (lastSequence.get(envelope.kind) ?? -1)) return;
      lastSequence.set(envelope.kind, sequence);
      seen.add(identity); if (seen.size > 512) seen.delete(seen.values().next().value!);
      await callbacks.event?.(envelope);
      if (envelope.kind === "revoked") { callbacks.status?.("waiting"); void refresh(); }
    }).catch(() => callbacks.status?.("reconnecting"));
  };
  async function refresh() {
    if(!active||enrollmentLost)return;
    const ticket = ++epoch;
    callbacks.status?.("connecting");
    if (channel && supabase) { void supabase.removeChannel(channel); channel = null; }
    descriptor = null; seen.clear(); lastSequence.clear();
    try {
      const session = await workstationRequest<PortableWorkstationSession>(undefined, callbacks.role, customerSnapshot, staffSnapshot);
      if (!active || ticket !== epoch) return;
      if(!acceptSession(session))return;
      callbacks.session?.(session); descriptor = session.current;
      if (!descriptor) { callbacks.status?.("waiting"); return; }
      const expected = descriptor;
      if (expected.latestEnvelope) ingest(expected.latestEnvelope, expected, ticket);
      if (!supabase) { callbacks.status?.("reconnecting"); return; }
      channel = supabase.channel(expected.topic, { config: { broadcast: { ack: false, self: true } } }).on("broadcast", { event: "portable-workstation" }, (message: { payload: PortableWorkstationEnvelope }) => ingest(message.payload, expected, ticket)).subscribe(status => {
        if (!active || ticket !== epoch) return;
        if (status === "SUBSCRIBED") {
          callbacks.status?.("connected");
          // Close the admission -> subscription race once, without refetching
          // a snapshot for individual receipt edits or customer intents.
          void workstationRequest<PortableWorkstationSession>(undefined, callbacks.role, customerSnapshot, staffSnapshot).then(session => {
            if(!active||ticket!==epoch||!acceptSession(session))return;
            if (active && ticket === epoch && session.current?.id === expected.id && session.current.generation === expected.generation && session.current.latestEnvelope) ingest(session.current.latestEnvelope, expected, ticket);
          }).catch(error => { if (active && ticket === epoch && [401,426].includes(error?.status)) loseEnrollment(error.status===426?'update-required':'revoked'); });
        }
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          callbacks.status?.("reconnecting");
          if (!retry) retry = setTimeout(() => { retry = null; void refresh(); }, 2500);
        }
      });
    } catch (error) { if (active && ticket === epoch) {
      if ([401,426].includes((error as { status?: number })?.status??0)) { loseEnrollment((error as {status:number}).status===426?'update-required':'revoked'); return; }
      callbacks.status?.("reconnecting"); retry = setTimeout(() => { retry = null; void refresh(); }, 5000);
    } }
  }
  const resume = () => { if (!enrollmentLost && document.visibilityState !== "hidden") void refresh(); };
  window.addEventListener("online", resume); window.addEventListener(PORTABLE_WORKSTATION_CHANGED, resume); document.addEventListener("visibilitychange", resume);
  void refresh();
  const request=async<T,>(input:PortableWorkstationAction):Promise<T>=>{
    if(!active||enrollmentLost)throw Object.assign(new Error('This POS session changed. Sign in again.'),{status:401});
    if(callbacks.role==='staff'&&!staffSnapshot)throw Object.assign(new Error('Confirm this POS session before continuing.'),{status:426});
    if(callbacks.role==='customer'&&!customerSnapshot)throw Object.assign(new Error('Confirm this customer session before continuing.'),{status:401});
    try{return await workstationRequest<T>(input,callbacks.role,customerSnapshot,staffSnapshot);}
    catch(error){if([401,426].includes((error as {status?:number}).status??0))loseEnrollment((error as {status:number}).status===426?'update-required':'revoked');throw error;}
  };
  return {
    current: () => descriptor,
    request,
    reconcile(next:PortableWorkstationDescriptor|null|undefined){if(callbacks.role==='customer'&&customerSnapshot&&next&&(next.id!==customerSnapshot.workstationId||next.generation!==customerSnapshot.generation)){loseEnrollment();return;}if(next&&(!descriptor||next.id!==descriptor.id||next.generation!==descriptor.generation||next.topic!==descriptor.topic))void refresh();},
    async send(action: string, payload: unknown, messageId = appLocalRequestId()) {
      if (!active || !descriptor) throw new Error("Connect this POS before continuing.");
      const expected = descriptor, ticket = epoch;
      const result=await request<{envelope?:PortableWorkstationEnvelope;delivery?:"broadcast"|"deferred"}>({action,payload,messageId});
      if(result.envelope&&result.envelope.generation!==expected.generation){void refresh();throw new Error("The POS connection changed. Please try again.");}
      if (!active || ticket !== epoch || descriptor !== expected) throw new Error("The POS connection changed. Please try again.");
      if (result.envelope) ingest(result.envelope, expected, ticket);
      if (result.delivery === "deferred" && !retry) { callbacks.status?.("reconnecting"); retry = setTimeout(() => { retry = null; void refresh(); }, 2500); }
      return result;
    },
    close() { active = false; epoch++; if (retry) clearTimeout(retry); if (channel && supabase) void supabase.removeChannel(channel); window.removeEventListener("online", resume); window.removeEventListener(PORTABLE_WORKSTATION_CHANGED, resume); document.removeEventListener("visibilitychange", resume); },
  };
}

export type StaffReceiptCallbacks = {
  tip(request: { id: string; cartId: string; revision: string; amount: number }): boolean | undefined;
  customer(request: { id: string; cartId: string; revision: string; customer: NonNullable<LocalReceiptPreview["payload"]["customer"]> }): boolean | undefined | Promise<boolean | undefined>;
  dismissCompleted(cartId: string): void;
  state?(): { dirty: boolean; pending: boolean; busy?: boolean };
};
/** The existing durable draft callbacks run before an acknowledgement can be sent. */
export function connectPairedStaffReceipt(callbacks: StaffReceiptCallbacks, expectedStaff?:PortableStaffSessionSnapshot, authorityScope?:string) {
  const desktopReceipt = connectDesktopStaffReceipt(callbacks, authorityScope, expectedStaff?.generation);
  let latest: LocalReceiptPreview | null = null, wireRevision = "", version = 0, sent = "", sentState = "", sending = false, closed = false, benefitsRevision = 0;
  const acknowledgements = new Map<string, WorkstationAck>();
  const pendingIntents = new Map<string, Promise<WorkstationAck>>();
  const connection = connectWorkstation({ role: "staff", expectedStaff, authorityScope, enrollmentLost:()=>{closed=true;}, session: () => { sent = ""; queueMicrotask(() => void publishLatest()); }, status: status => { if (status === "connected") { sent = ""; void publishLatest(); } }, event: envelope => {
    // A cashier decision must not hold the verified-frame queue: revocations,
    // liveness and later frames still need to be processed while it is open.
    void receiveIntent(envelope).catch(() => {});
  } });
  async function receiveIntent(envelope: PortableWorkstationEnvelope) {
    if (closed || envelope.kind !== "intent" || connection.current()?.role !== "staff") return;
    const intent = envelope.payload as WorkstationIntent;
    if (!intent || typeof intent.id !== "string") return;
    const previous = acknowledgements.get(intent.id);
    if (previous) { await connection.send("ack", previous, intent.id); return; }
    let pending = pendingIntents.get(intent.id);
    if (!pending) {
      pending = (async (): Promise<WorkstationAck> => {
        const current = latest;
        let accepted = false;
        try {
          if (current && intent.cartId === current.cartId && intent.revision === wireRevision && !current.completedAt) {
            if (intent.kind === "tip" && Number.isFinite(intent.amount) && intent.amount >= 0 && intent.amount <= 100000) accepted = callbacks.tip({ ...intent, revision: current.revision }) === true;
            // The writer may need customer-change confirmation and a shared
            // attachment transaction. Its durable result must precede the ack.
            if (intent.kind === "customer" && intent.customer && typeof intent.customer.name === "string") accepted = await callbacks.customer({ ...intent, revision: current.revision }) === true;
            if (intent.kind === "benefitsChanged" && intent.customerId === (current.payload.customer?.id ?? null) && (!intent.visitId || intent.visitId === current.payload.customer?.visitId)) {
              notifyPortableBenefitsChanged({ domain: intent.domain, visitId: intent.visitId, remote: true }); accepted = true;
            }
          }
          if (intent.kind === "dismiss" && current?.completedAt && intent.cartId === current.cartId && intent.revision === wireRevision) { callbacks.dismissCompleted(intent.cartId); accepted = true; }
        } catch { accepted = false; }
        return { id: intent.id, cartId: intent.cartId, revision: intent.revision, accepted: accepted && !closed };
      })();
      pendingIntents.set(intent.id, pending);
    }
    const ack = await pending;
    pendingIntents.delete(intent.id);
    if (closed) return;
    acknowledgements.set(intent.id, ack); if (acknowledgements.size > 256) acknowledgements.delete(acknowledgements.keys().next().value!);
    await connection.send("ack", ack, intent.id);
  }
  async function publishLatest() {
    if (sending || closed || !latest || connection.current()?.role !== "staff") return;
    sending = true;
    try {
      while (!closed && latest) {
        const preview = latest, ticket = version;
        const revision = await workstationRevision(preview.revision);
        if (ticket !== version) continue;
        wireRevision = revision;
        const { token: _token, ...payload } = preview.payload;
        void _token;
        const wire: WorkstationPreview = { ...preview, payload, revision, busy: callbacks.state?.().busy ?? false, benefitsRevision };
        const signature = JSON.stringify(wire);
        if (sent === signature) break;
        const heartbeatState = JSON.stringify(state());
        if (heartbeatState !== sentState) { await connection.request({ action: "heartbeat", ...state(), cartId: preview.cartId, revision }); sentState = heartbeatState; }
        await connection.send("preview", wire);
        sent = signature;
        if (ticket === version) break;
      }
    } catch { sent = ""; } finally { sending = false; }
  }
  const state = () => callbacks.state?.() ?? { dirty: !!latest?.payload.staffLines.length, pending: false };
  const heartbeat = setInterval(() => { if (connection.current()?.role === "staff") void connection.request<{current:PortableWorkstationDescriptor}>({ action: "heartbeat", ...state(), cartId: latest?.cartId ?? null, revision: wireRevision || null }).then(r=>connection.reconcile(r.current)).catch(() => {}); void publishLatest(); }, 10000);
  const locked = () => { void connection.request({ action: "heartbeat", online: false, ...state(), cartId: latest?.cartId ?? null, revision: wireRevision || null }).catch(() => {}); connection.close(); };
  window.addEventListener("kingpos:portable-lock", locked);
  const unsubscribeBenefits = subscribePortableBenefitsChanged(change => { if (!change.remote && latest && (!change.visitId || !latest.payload.customer?.visitId || change.visitId === latest.payload.customer.visitId)) { benefitsRevision++; version++; void publishLatest(); } });
  return {
    publish(preview: LocalReceiptPreview) { latest = preview; version++; desktopReceipt?.publish(preview); void publishLatest(); },
    close() { closed = true; desktopReceipt?.close(); unsubscribeBenefits(); clearInterval(heartbeat); window.removeEventListener("kingpos:portable-lock", locked); connection.close(); },
  };
}

export type PairedDisplayTransport = {
  subscribe(receive: (preview: LocalReceiptPreview | null) => void, status: WorkstationCallbacks["status"]): () => void;
  tip(preview: LocalReceiptPreview, amount: number): Promise<boolean>;
  customer(preview: LocalReceiptPreview, customer: NonNullable<LocalReceiptPreview["payload"]["customer"]>): Promise<boolean>;
  dismiss(preview: LocalReceiptPreview): void;
  command<T>(command: string, input: Record<string, unknown>): Promise<T>;
  subscribeBenefits(listener: () => void): () => void;
  getScopeKey(): string;
};
export function createPairedDisplayTransport(id: string, onEnrollmentLost?: (reason?:PortableSessionLoss["reason"]) => void, onPermission?: (allowed: boolean,reason?:'another-window'|'view-only'|'reconnecting') => void, initialGeneration?:number): PairedDisplayTransport {
  let denied = false;
  const native = typeof window === "undefined" ? undefined : window.kingposDisplay?.session;
  const lost = (reason?: PortableSessionLoss["reason"]) => { denied = true; if (native && initialGeneration !== undefined) void native.deny({workstationId: id, generation: initialGeneration}).catch(() => {}); onEnrollmentLost?.(reason); };
  const permission = (allowed: boolean, reason?: 'another-window'|'view-only'|'reconnecting') => {
    const state = native?.state();
    onPermission?.(!denied && native && state?.locked === false && state.customer?.workstationId === id ? true : allowed, reason);
  };
  return withDesktopCustomerReceipt(createCloudPairedDisplayTransport(id, lost, permission, initialGeneration), id, onPermission);
}
function createCloudPairedDisplayTransport(id: string, onEnrollmentLost?: (reason?:PortableSessionLoss["reason"]) => void, onPermission?: (allowed: boolean,reason?:'another-window'|'view-only'|'reconnecting') => void, initialGeneration?:number): PairedDisplayTransport {
  let connection: ReturnType<typeof connectWorkstation> | null = null;
  let expectedCustomer:PortableCustomerSessionSnapshot|undefined=initialGeneration===undefined?undefined:{workstationId:id,generation:initialGeneration};
  let enrollmentLost=false,clearPreview:(()=>void)|undefined;
  let preview: LocalReceiptPreview | null = null;
  let unavailableSequence = -1;
  let lastPresence = Date.now();
  let windowAllowed=false;
  let admissionCheck: Promise<boolean> | null = null, admissionEpoch = 0;
  const benefitListeners = new Set<() => void>();
  const scope = () => JSON.stringify([preview?.cartId, preview?.revision, preview?.payload.customer?.id, preview?.payload.customer?.visitId]);
  const changed = () => { for (const listener of benefitListeners) listener(); };
  const pending = new Map<string, { resolve(value: boolean): void; timer: ReturnType<typeof setTimeout> }>();
  const failPending = () => { for (const value of pending.values()) { clearTimeout(value.timer); value.resolve(false); } pending.clear(); };
  const loseEnrollment=(reason:PortableSessionLoss['reason']='revoked')=>{if(enrollmentLost)return;enrollmentLost=true;windowAllowed=false;preview=null;failPending();clearPreview?.();changed();connection?.close();onPermission?.(false,'reconnecting');onEnrollmentLost?.(reason);};
  const requireSnapshot=()=>{if(enrollmentLost||!expectedCustomer)throw Object.assign(new Error('This customer session changed. Connect this screen again.'),{status:401});return expectedCustomer;};
  const acceptCustomerSession=(session:PortableWorkstationSession)=>{if(session.role!=='customer'||!session.current||session.current.id!==id||expectedCustomer&&session.current.generation!==expectedCustomer.generation){loseEnrollment();return false;}expectedCustomer??={workstationId:id,generation:session.current.generation};return true;};
  const ensureCustomerWindow = () => {
    if (admissionCheck) return admissionCheck;
    const epoch = admissionEpoch;
    const check = (async () => {
      const expected = requireSnapshot();
      const state = await workstationRequest<{current:PortableWorkstationDescriptor&{waitForWindow?:boolean}}>({action:"customerAdmission"},undefined,expected);
      if (enrollmentLost || epoch !== admissionEpoch) return false;
      if (state.current.generation !== expected.generation) { loseEnrollment(); return false; }
      if (typeof state.current.topic === "string" && typeof state.current.verificationKey === "string") connection?.reconcile(state.current);
      windowAllowed = state.current.canInteract === true;
      onPermission?.(windowAllowed, state.current.waitForWindow ? "another-window" : "view-only");
      return windowAllowed;
    })();
    admissionCheck = check;
    void check.finally(() => { if (admissionCheck === check) admissionCheck = null; }).catch(() => {});
    return check;
  };
  async function intent(value: Omit<WorkstationIntent, "id">): Promise<boolean> {
    if (!windowAllowed || !connection || !preview || preview.cartId !== value.cartId || preview.revision !== value.revision) return false;
    const requestId = appLocalRequestId();
    const finish=beginCustomerRoleOperation();
    return new Promise<boolean>(resolve => {
      const complete=(value:boolean)=>{finish();resolve(value);};
      const timer = setTimeout(() => { pending.delete(requestId); complete(false); }, value.kind === "customer" ? 60000 : 12000);
      pending.set(requestId, { resolve:complete, timer });
      void connection!.send("intent", { ...value, id: requestId }, requestId).catch(() => { clearTimeout(timer); pending.delete(requestId); complete(false); });
    });
  }
  return {
    subscribe(receive, status) {
      clearPreview=()=>receive(null); changed();
      connection = connectWorkstation({ role: "customer", expectedCustomer, enrollmentLost: loseEnrollment, status: next => { if (next === "reconnecting" || next === "waiting") { preview = null; failPending(); receive(null); changed(); } status?.(next); }, session: session => { if(!acceptCustomerSession(session))return;unavailableSequence = -1; lastPresence = Date.now(); if (!session.current?.staffOnline) { preview = null; unavailableSequence = session.current?.sequence ?? session.current?.latestEnvelope?.sequence ?? -1; failPending(); receive(null); changed(); }void admit(); }, event: envelope => {
        if (envelope.kind === "preview" && envelope.sequence > unavailableSequence && validWorkstationPreview(envelope.payload)) { const value = envelope.payload; preview = Object.assign({ ...value, payload: { ...value.payload, token: "workstation:" + id } }, { workstationSequence: envelope.sequence }); receive(preview); changed(); }
        if (envelope.kind === "ack") { const ack = envelope.payload as WorkstationAck; const value = pending.get(ack.id); if (value) { clearTimeout(value.timer); pending.delete(ack.id); value.resolve(ack.accepted === true); } }
        if (envelope.kind === "presence" || envelope.kind === "preview") lastPresence = Date.now();
        if (envelope.kind === "revoked" || envelope.kind === "presence" && envelope.payload.staffOnline === false) { unavailableSequence = envelope.sequence; preview = null; failPending(); receive(null); changed(); }
      } });
      // Reconcile enrollment even when a removal broadcast was missed. A removed
      // viewer must stop receiving bills and must never silently enroll again.
      let admitting=false,closed=false;
      const admit=async()=>{if(closed||enrollmentLost||!expectedCustomer||admitting||document.visibilityState==='hidden')return;admitting=true;try{await ensureCustomerWindow();}catch(error){if(closed||enrollmentLost)return;windowAllowed=false;onPermission?.(false,"reconnecting");if([401,426].includes((error as {status?:number}).status??0))loseEnrollment((error as {status:number}).status===426?'update-required':'revoked');}finally{admitting=false;}};
      void admit();const admission=setInterval(()=>void admit(),10000);
      const release=()=>{windowAllowed=false;onPermission?.(false,"reconnecting");if(!enrollmentLost&&expectedCustomer)void workstationRequest({action:'releaseCustomerWindow'},undefined,expectedCustomer).catch(error=>{if(error?.status===401)loseEnrollment();});};
      const visibility=()=>{if(document.visibilityState==='hidden')release();else void admit();};
      window.addEventListener('pagehide',release);document.addEventListener('visibilitychange',visibility);
      const liveness = setInterval(() => { if (preview && Date.now() - lastPresence > 30000) { preview = null; failPending(); receive(null); changed(); status?.("waiting"); } }, 3000);
      return () => { closed=true;admissionEpoch++;window.removeEventListener('pagehide',release);document.removeEventListener('visibilitychange',visibility);release();clearInterval(admission);clearInterval(liveness); connection?.close(); connection = null; failPending(); };
    },
    tip: (value, amount) => intent({ kind: "tip", cartId: value.cartId, revision: value.revision, amount } as Omit<WorkstationIntent, "id">),
    customer: (value, customer) => intent({ kind: "customer", cartId: value.cartId, revision: value.revision, customer } as Omit<WorkstationIntent, "id">),
    dismiss: value => { void intent({ kind: "dismiss", cartId: value.cartId, revision: value.revision }); },
    subscribeBenefits(listener) { benefitListeners.add(listener); return () => { benefitListeners.delete(listener); }; },
    getScopeKey: scope,
    command: async <T,>(command: string, input: Record<string, unknown>) => {
      const finish=beginCustomerRoleOperation();
      try{
        if(!expectedCustomer&&!enrollmentLost){const session=await workstationRequest<PortableWorkstationSession>(undefined,'customer');if(!acceptCustomerSession(session))throw Object.assign(new Error('This customer session changed. Connect this screen again.'),{status:401});}
        const expected=requireSnapshot();
        if(command==='settings'){const session=await workstationRequest<PortableWorkstationSession>(undefined,'customer',expected);if(!acceptCustomerSession(session))throw Object.assign(new Error('This customer session changed. Connect this screen again.'),{status:401});return session.settings as T;}
        // Initial effects can request activity/tip options before subscribe's
        // asynchronous window claim finishes. Share that exact claim instead
        // of reporting this same fresh document as "another active window".
        if (!windowAllowed && !await ensureCustomerWindow()) throw Object.assign(new Error("Customer controls are active in another window. Close it and try again."), {status:409});
      const benefits = command === "rewards" || command === "gift";
      const standalone = command === "rewards" && input.balanceOnly === true && input.op === "load";
      const expectedScope = scope(), customer = preview?.payload.customer;
      const checkout = benefits && !standalone && preview ? { cartId: preview.cartId, revision: preview.revision, customerId: customer?.id ?? null, ...(customer?.visitId ? { visitId: customer.visitId } : {}) } : undefined;
      const safeRead = command === "rewards" && input.op === "load" || command === "gift" && input.op === "read";
      for (let attempt = 0; ; attempt++) {
        try {
          const result = await workstationRequest<T>({ action: "customerAction", command, input: { ...input, ...(checkout ? { checkout } : {}) } }, undefined, expected);
          if (enrollmentLost) throw Object.assign(new Error("This customer session changed. Connect this screen again."), {status:401});
          if (benefits && !standalone && expectedScope !== scope()) throw new Error("The customer changed. Please review the current ticket.");
          return result;
        } catch (error) {
          if (!safeRead || attempt >= 6 || (error as { status?: number }).status !== 409 || expectedScope !== scope()) throw error;
          await new Promise(resolve => setTimeout(resolve, 150));
        }
      }
      }catch(error){if([401,426].includes((error as {status?:number}).status??0))loseEnrollment((error as {status:number}).status===426?'update-required':'revoked');throw error;}finally{finish();}
    },
  };
}

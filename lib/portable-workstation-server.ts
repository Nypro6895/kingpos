import "server-only";
import { PORTABLE_SESSION_CLIENT_PROTOCOL, PORTABLE_SESSION_UPGRADE_MESSAGE, supportsPortableSessionProtocol } from "@/lib/portable-session-protocol";
import { createClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { createHash, createHmac, createPrivateKey, createPublicKey, randomBytes, randomUUID, sign, timingSafeEqual } from "node:crypto";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { portableWorkstationSigningPayload, validWorkstationPreview, type WorkstationAck } from "@/lib/portable-workstation-protocol";
import type { PortableRoleAdmission, PortableRoleExitResult, PortableWorkstationDescriptor, PortableWorkstationEnvelope, PortableWorkstationEventKind, PortableWorkstationSession, PortableWorkstationSummary } from "@/types/portable-workstation";
import type { PosLiveDraftView } from "@/types/pos-desk";

export const PORTABLE_WORKSTATION_STAFF_COOKIE = "reylumi-portable-workstation";
export const PORTABLE_WORKSTATION_CUSTOMER_COOKIE = "reylumi-customer-workstation";
const ATTEMPT_COOKIE = "reylumi-workstation-pair-attempt";
const CHECK_IN_VISIT_COOKIE_PREFIX = "reylumi-check-in-visit-";
const CHECK_IN_VISIT_SECONDS = 30 * 60;
const MAX_CHECK_IN_VISIT_GRANTS = 12;
const YEAR = 31_536_000;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
type RecordValue = Record<string, unknown>;
type Station = {
  id: string; salon_id: string; key_id: string; draft_id: string; label: string;
  generation: number; event_sequence: number; topic: string; writer_hash: string; writer_device: string;
  lease_until: string | null; heartbeat_at: string | null; dirty: boolean; pending: boolean;
  customer_hash: string | null; latest_envelope: PortableWorkstationEnvelope | null;
  cart_id: string | null; revision: string | null; code_expires_at?: string;
  can_interact?: boolean;
  connections?: PortableWorkstationSummary["connections"];
};
type StaffActor = { role: "staff"; keyId: string; salonId: string; deviceId: string; credentialHash: string; workstationId?: string; enrollmentGeneration?:string };
type CustomerActor = { role: "customer"; credentialHash: string; workstationId: string; windowId?: string };
type Actor = StaffActor | CustomerActor | { role: "pair"; attemptHash: string; networkHash: string };
type StaffContext = { actor: StaffActor; secret: string; signature: string; deviceId: string; accessId?:string };

export class PortableWorkstationError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}
function serverSecret() {
  const secret = process.env.PORTABLE_WORKSTATION_SIGNING_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) throw new PortableWorkstationError("Workstation pairing is temporarily unavailable.", 503);
  return secret;
}
function hash(value: string) { return createHash("sha256").update(value).digest("hex"); }
function keyedHash(purpose: string, value: string) { return createHmac("sha256", serverSecret()).update(purpose + ":" + value).digest("hex"); }
function serviceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new PortableWorkstationError("Workstation pairing is temporarily unavailable.", 503);
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}
function signingKey() {
  const seed = createHmac("sha256", serverSecret()).update("portable-workstation-ed25519-v1").digest();
  return createPrivateKey({ key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), seed]), format: "der", type: "pkcs8" });
}
export function portableWorkstationVerificationKey() { return createPublicKey(signingKey()).export({ format: "der", type: "spki" }).toString("base64"); }
function cookieOptions(request?: Request) {
  return { httpOnly: true, sameSite: "lax" as const, secure: request ? new URL(request.url).protocol === "https:" : process.env.NODE_ENV === "production", path: "/", maxAge: YEAR };
}
function readEnrollment(value?: string) {
  if (!value) return null;
  const [id, secret, extra] = value.split(".");
  return UUID.test(id ?? "") && /^[a-f0-9]{64}$/.test(secret ?? "") && !extra ? { id, secret } : null;
}
async function command<T>(action: string, actor: Actor, input: RecordValue = {}): Promise<T> {
  const { data, error } = await serviceClient().rpc("portable_workstation_command", { p_action: action, p_actor: actor, p_input: input }).abortSignal(AbortSignal.timeout(10_000));
  if (error) throw new PortableWorkstationError("Workstation pairing is temporarily unavailable.", 503);
  if (data?.error) throw new PortableWorkstationError(String(data.error), Number(data.status) || 400);
  return data as T;
}
/** The service-only RPC checks the PIN itself; no Owner authority is borrowed. */
export async function admitPortablePosRole(input: {
  accessId: string; passcode: string; deviceId: string; deviceSecret: string; label: string;
  userAgent: string; requestId: string; confirm: boolean; expectedGeneration?: string; legacyResume: boolean;
}) {
  const result = await serviceClient().rpc("admit_portable_pos_role", {
    p_access_id: input.accessId, p_passcode: input.passcode, p_device: input.deviceId,
    p_secret: input.deviceSecret, p_label: input.label, p_user_agent: input.userAgent,
    p_request: input.requestId, p_confirm: input.confirm,
    p_expected_generation: input.expectedGeneration ?? null, p_legacy_resume: input.legacyResume,
  }).abortSignal(AbortSignal.timeout(12000));
  if (!result.error && isRecord(result.data) && result.data.kind === "ready") await notifyRoleRetired(result.data);
  return result;
}
async function staffContext(request?: Request, expected?: unknown, readOnly = false): Promise<StaffContext> {
  const store = await cookies();
  const keyId = store.get("kingpos-portable-pos-key-id")?.value;
  const signature = store.get("kingpos-portable-pos-session")?.value;
  if (!keyId || !signature || store.get("kingpos-portable-local-lock")?.value === "1") throw new PortableWorkstationError("Sign in with a Portable POS ID first.", 401);
  const client = createSupabaseServerClient();
  if (!client) throw new PortableWorkstationError("Portable POS is temporarily unavailable.", 503);
  const { data, error } = await client.rpc("get_pos_portable_access_context", { p_key_id: keyId, p_session_signature: signature }).abortSignal(AbortSignal.timeout(10000));
  if (error) throw new PortableWorkstationError("Portable POS is temporarily unavailable.", 503);
  if (!data || data.key_id !== keyId || !data.salon_id || !Array.isArray(data.capabilities) || !data.capabilities.includes("portable.pos.use")) throw new PortableWorkstationError("Portable POS access is unavailable. Sign in again.", 401);
  const admission=await client.rpc('get_portable_device_admission',{p_key:keyId,p_signature:signature}).abortSignal(AbortSignal.timeout(10000));
  if(admission.error)throw new PortableWorkstationError('Could not confirm this device registration.',503);
  if (expected !== undefined && (!isRecord(expected) || typeof expected.keyId !== "string" || !UUID.test(expected.keyId) ||
    typeof expected.generation !== "string" || !UUID.test(expected.generation) || expected.keyId !== keyId || expected.generation !== admission.data?.generation)) {
    throw new PortableWorkstationError("This POS session changed. Sign in again with the current ID and passcode.", 401);
  }
  const enrolled = readEnrollment(store.get(PORTABLE_WORKSTATION_STAFF_COOKIE)?.value);
  const secret = enrolled?.secret ?? randomBytes(32).toString("hex");
  let deviceId = store.get("kingpos-workspace-device")?.value ?? "";
  if (!UUID.test(deviceId)) {
    if (readOnly) {
      // A passive response must not overwrite cookies from a newer login.
      // The signed admission already identifies an enrolled device. Legacy
      // listing needs a UUID only; explicit create/select persists its device.
      const enrolledDevice = admission.data?.deviceId;
      deviceId = typeof enrolledDevice === "string" && UUID.test(enrolledDevice) ? enrolledDevice : randomUUID();
    } else {
      if (!request) throw new PortableWorkstationError("Prepare this POS device first.", 409);
      deviceId = randomUUID(); store.set("kingpos-workspace-device", deviceId, cookieOptions(request));
    }
  }
  return { secret, signature, deviceId, accessId:data.access_id, actor: { role: "staff", keyId, salonId: data.salon_id, deviceId, credentialHash: hash(secret),enrollmentGeneration:admission.data?.generation, ...(enrolled ? { workstationId: enrolled.id } : {}) } };
}
function assertCustomerSnapshot(station: Station, expected?: unknown) {
  if (expected === undefined) return;
  if (!isRecord(expected) || typeof expected.workstationId !== "string" || !UUID.test(expected.workstationId) ||
    !Number.isSafeInteger(expected.generation) || expected.workstationId !== station.id || expected.generation !== station.generation) {
    throw new PortableWorkstationError("This customer session changed. Sign in again with the current ID and passcode.", 401);
  }
}
async function customerContext(windowId?: unknown, expected?: unknown) {
  const enrolled = readEnrollment((await cookies()).get(PORTABLE_WORKSTATION_CUSTOMER_COOKIE)?.value);
  if (!enrolled) throw new PortableWorkstationError("Pair this customer screen first.", 401);
  const actor: CustomerActor = { role: "customer", workstationId: enrolled.id, credentialHash: hash(enrolled.secret), ...(typeof windowId==="string"&&UUID.test(windowId)?{windowId}:{}) };
  const station = await command<Station>("current", actor);
  assertCustomerSnapshot(station, expected);
  return { actor, station, enrolled };
}
async function roleRpc<T>(name: "admit_portable_customer_role" | "exit_portable_pos_role" | "exit_portable_customer_role" | "consume_portable_role_handoff", input: RecordValue): Promise<T> {
  const { data, error } = await serviceClient().rpc(name, input).abortSignal(AbortSignal.timeout(10000));
  if (error) throw new PortableWorkstationError("This role connection could not be confirmed. Reconnect and try again.", 503);
  if (data?.error) throw new PortableWorkstationError(String(data.error), Number(data.status) || 400);
  if (!isRecord(data)) throw new PortableWorkstationError("This role connection could not be confirmed. Reconnect and try again.", 503);
  return data as T;
}
function customerTransfer(value: RecordValue): PortableRoleAdmission {
  if (value.role !== "customer" || !UUID.test(String(value.expectedConnection ?? "")) ||
    !UUID.test(String(value.expectedWorkstation ?? "")) || !Number.isSafeInteger(value.expectedGeneration) || Number(value.expectedGeneration) < 1) {
    throw new PortableWorkstationError("The customer transfer could not be confirmed. Reconnect and try again.", 503);
  }
  return { kind: "transfer_required", role: "customer", expectedConnection: String(value.expectedConnection),
    expectedWorkstation: String(value.expectedWorkstation), expectedGeneration: Number(value.expectedGeneration),
    ...(typeof value.deviceLabel === "string" ? { deviceLabel: value.deviceLabel.slice(0, 64) } : {}) };
}
function expectedStaffRole(value: unknown) {
  if (!isRecord(value) || typeof value.keyId !== "string" || !UUID.test(value.keyId) ||
    typeof value.generation !== "string" || !UUID.test(value.generation)) {
    throw new PortableWorkstationError("Confirm the current POS session before continuing.", 426);
  }
  return { keyId: value.keyId, generation: value.generation };
}
function expectedCustomerRole(value: unknown) {
  if (!isRecord(value) || typeof value.workstationId !== "string" || !UUID.test(value.workstationId) ||
    !Number.isSafeInteger(value.generation) || Number(value.generation) < 1) {
    throw new PortableWorkstationError("Confirm the current customer session before continuing.", 426);
  }
  return { workstationId: value.workstationId, generation: Number(value.generation) };
}
/** An old response must never clear newer shared role cookies. Only SQL authority is revoked. */
async function exitOwnRole(input: RecordValue): Promise<PortableRoleExitResult> {
  if (typeof input.requestId !== "string" || !UUID.test(input.requestId)) throw new PortableWorkstationError("Reconnect and confirm leaving this role again.", 400);
  const store = await cookies();
  let result: RecordValue;
  if (input.role === "staff") {
    const expected = expectedStaffRole(input.expectedStaff);
    const keyId = store.get("kingpos-portable-pos-key-id")?.value;
    const signature = store.get("kingpos-portable-pos-session")?.value;
    if (!keyId || !signature || keyId !== expected.keyId) throw new PortableWorkstationError("This POS session changed. Sign in again.", 401);
    result = await roleRpc("exit_portable_pos_role", { p_key: keyId, p_signature: signature, p_generation: expected.generation, p_request: input.requestId });
  } else if (input.role === "customer") {
    const expected = expectedCustomerRole(input.expectedCustomer);
    const enrolled = readEnrollment(store.get(PORTABLE_WORKSTATION_CUSTOMER_COOKIE)?.value);
    if (!enrolled || enrolled.id !== expected.workstationId) throw new PortableWorkstationError("This customer session changed. Sign in again.", 401);
    // SQL resolves either the current connection or this exact receipt after
    // a lost exit response. No client-provided actor/connection is trusted.
    result = await roleRpc("exit_portable_customer_role", { p_workstation: enrolled.id, p_secret: enrolled.secret,
      p_connection: null, p_generation: expected.generation, p_request: input.requestId });
  } else throw new PortableWorkstationError("Choose the role to leave.", 400);
  if (result.ok !== true || result.role !== input.role) throw new PortableWorkstationError("Leaving this role could not be confirmed. Reconnect and try again.", 503);
  await notifyRoleRetired(result);
  // Deliberately no set/delete, including on replay: G1's delayed response
  // cannot erase G2's POS or Customer cookie after a fresh sign-in.
  return { ok: true, role: input.role, replayed: result.replayed === true };
}
/** This transport is called by Electron main with a body HMAC made from its
 * HttpOnly device secret. A browser renderer cannot mint the proof. It never
 * writes shared role cookies; main installs the result only in an isolated
 * Customer partition after checking the response's exact authority. */
export async function handlePortableNativeCustomerRequest(request: Request, raw: string) {
  const { effectiveRequestOrigin } = await import("@/lib/request-origin");
  const store = await cookies(), origin = effectiveRequestOrigin(request);
  const deviceSecret = store.get("reylumi-portable-device-secret")?.value;
  const proof = request.headers.get("x-reylumi-native-proof") ?? "";
  if (!deviceSecret || !/^[a-f0-9]{64}$/.test(deviceSecret) || !/^[a-f0-9]{64}$/.test(proof)) throw new PortableWorkstationError("Native POS proof required.", 403);
  const expected = createHmac("sha256", deviceSecret).update("reylumi-native-customer:v1\n" + origin + "\n/api/pos/portable/native-customer\n" + raw).digest("hex");
  if (!timingSafeEqual(Buffer.from(proof, "hex"), Buffer.from(expected, "hex"))) throw new PortableWorkstationError("Native POS proof required.", 403);
  let input: RecordValue;
  try { input = JSON.parse(raw); } catch { throw new PortableWorkstationError("Invalid native request.", 400); }
  if (!isRecord(input) || !["check", "enroll", "exit"].includes(String(input.action)) || !UUID.test(String(input.requestId ?? "")) ||
    !Number.isSafeInteger(input.at) || Math.abs(Date.now() - Number(input.at)) > 60000 ||
    typeof input.scope !== "string" || input.scope.split(":").length !== 2 || !input.scope.split(":").every(value => UUID.test(value))) throw new PortableWorkstationError("Refresh the native POS request.", 400);
  const authority = expectedStaffRole({ keyId: input.scope.split(":")[1], generation: input.generation });
  if (input.action === "exit") return exitOwnRole({ role: "staff", requestId: input.requestId, expectedStaff: authority });
  const context = await staffContext(request, authority, true);
  if (input.scope !== context.actor.salonId + ":" + context.actor.keyId) throw new PortableWorkstationError("This POS scope changed.", 401);
  const enrollment = await serviceClient().from("portable_device_enrollments").select("device_id,secret_hash,generation,revoked_at")
    .eq("key_id", authority.keyId).abortSignal(AbortSignal.timeout(10000)).maybeSingle();
  if (enrollment.error) throw new PortableWorkstationError("Connect to confirm this Windows POS.", 503);
  if (!enrollment.data || enrollment.data.revoked_at || enrollment.data.generation !== authority.generation || enrollment.data.device_id !== context.deviceId || enrollment.data.secret_hash !== hash(deviceSecret)) throw new PortableWorkstationError("This Windows POS registration changed.", 401);
  const station = await command<Station>("current", context.actor);
  if (input.action === "check") {
    const legacy = await serviceClient().from("portable_retired_draft_tokens").select("retired_token")
      .eq("key_id", authority.keyId).eq("device_id", context.deviceId).limit(100).abortSignal(AbortSignal.timeout(10000));
    if (legacy.error) throw new PortableWorkstationError("Connect to prepare this ID's saved draft recovery.", 503);
    return { scope: input.scope, generation: authority.generation, workstationId: station.id,
      legacyTokens: (legacy.data ?? []).map(row => row.retired_token).filter((value): value is string => typeof value === "string" && /^[A-Za-z0-9_-]{16,200}$/.test(value)) };
  }
  if (!/^[a-f0-9]{64}$/.test(String(input.customerSecret ?? "")) ||
    input.expectedConnection !== undefined && !UUID.test(String(input.expectedConnection)) ||
    input.expectedGeneration !== undefined && (!Number.isSafeInteger(input.expectedGeneration) || Number(input.expectedGeneration) < 1) ||
    (input.expectedConnection === undefined) !== (input.expectedGeneration === undefined)) throw new PortableWorkstationError("Invalid native customer enrollment.", 400);
  const { data, error } = await serviceClient().rpc("admit_portable_native_customer", {
    p_key: authority.keyId, p_signature: context.signature, p_device: context.deviceId, p_device_secret: deviceSecret,
    p_generation: authority.generation, p_workstation: station.id, p_request: input.requestId, p_customer_secret: input.customerSecret,
    p_expected_connection: input.expectedConnection ?? null, p_expected_generation: input.expectedGeneration ?? null,
  }).abortSignal(AbortSignal.timeout(10000));
  if (error) throw new PortableWorkstationError("Connect to prepare the Windows customer screen.", 503);
  if (data?.error) throw new PortableWorkstationError(String(data.error), Number(data.status) || 400);
  if (!isRecord(data) || !["ready", "transfer_required"].includes(String(data.kind))) throw new PortableWorkstationError("The customer enrollment could not be confirmed.", 503);
  if (data.kind === "ready") await notifyRoleRetired(data);
  // No service descriptor, writer identity, bearer token or staff credential.
  return data.kind === "transfer_required" ? { kind: data.kind, connectionId: data.connectionId, generation: data.generation, deviceLabel: data.deviceLabel } :
    { kind: data.kind, workstationId: data.workstationId, generation: data.generation, salonId: data.salonId };
}
async function consumeRoleEntry(input: RecordValue) {
  if (typeof input.nonce !== "string" || !/^[a-f0-9]{64}$/.test(input.nonce) ||
    typeof input.documentId !== "string" || !UUID.test(input.documentId)) throw new PortableWorkstationError("Sign in with your PIN to open this document.", 400);
  if (input.role === "staff") {
    const expected = expectedStaffRole(input.expectedStaff);
    const context = await staffContext(undefined, expected);
    const result = await roleRpc<RecordValue>("consume_portable_role_handoff", { p_nonce: input.nonce, p_document: input.documentId,
      p_role: "staff", p_key: context.actor.keyId, p_signature: context.signature,
      p_staff_generation: expected.generation, p_workstation: null, p_secret: null, p_connection: null, p_customer_generation: null });
    if (result.ok !== true || result.role !== "staff") throw new PortableWorkstationError("Sign in again to open this POS document.", 401);
    return { authorized: true as const, role: "staff" as const, scope: context.actor.salonId + ":" + context.actor.keyId, generation: expected.generation };
  }
  if (input.role === "customer") {
    const expected = expectedCustomerRole(input.expectedCustomer);
    const { station, enrolled } = await customerContext(undefined, expected);
    const result = await roleRpc<RecordValue>("consume_portable_role_handoff", { p_nonce: input.nonce, p_document: input.documentId,
      p_role: "customer", p_key: station.key_id, p_signature: null, p_staff_generation: null,
      p_workstation: enrolled.id, p_secret: enrolled.secret, p_connection: null, p_customer_generation: expected.generation });
    if (result.ok !== true || result.role !== "customer") throw new PortableWorkstationError("Sign in again to open this customer document.", 401);
    return { authorized: true as const, role: "customer" as const, scope: station.salon_id + ":" + station.key_id, generation: expected.generation };
  }
  throw new PortableWorkstationError("Choose the role to open.", 400);
}
function summary(station: Station): PortableWorkstationSummary {
  const now = Date.now();
  const preview = station.latest_envelope?.payload;
  const receipt = preview && isRecord(preview.payload) ? preview.payload : null;
  const emptyPreview = preview?.cartId === station.cart_id && preview?.revision === station.revision && receipt && Array.isArray(receipt.staffLines) && receipt.staffLines.length === 0 && receipt.total === 0 && receipt.customer === null;
  return { id: station.id, label: station.label, generation: station.generation, customerPaired: !!station.customer_hash,
    canInteract: station.can_interact !== false, connections: station.connections,
    staffOnline: !!station.lease_until && Date.parse(station.lease_until) > now,
    canHandover: !!station.heartbeat_at && Date.parse(station.heartbeat_at) > now - 20_000 && !station.dirty && !station.pending && !!station.cart_id && !!station.revision && !!emptyPreview };
}
function descriptor(station: Station, role: "staff" | "customer"): PortableWorkstationDescriptor {
  const state = summary(station);
  return { ...state, role, sequence: Number(station.event_sequence), topic: station.topic, verificationKey: portableWorkstationVerificationKey(), latestEnvelope: role === "customer" && !state.staffOnline ? null : station.latest_envelope };
}
async function draftToken(station: Station) {
  const { data, error } = await serviceClient().from("pos_live_drafts").select("token").eq("id", station.draft_id).eq("salon_id", station.salon_id).single();
  if (error || !data?.token) throw new PortableWorkstationError("The workstation receipt is unavailable.", 503);
  return String(data.token);
}
async function draftLifecycle(station: Station) {
  const { data, error } = await serviceClient().from("pos_live_drafts").select("token,status,reset_at").eq("id", station.draft_id).eq("salon_id", station.salon_id).single();
  if (error || !data?.token) throw new PortableWorkstationError("The workstation receipt is unavailable.", 503);
  return { token: String(data.token), status: String(data.status), resetAt: data.reset_at ? String(data.reset_at) : null };
}
/** Never return the legacy bearer in a snapshot, nested result, URL or revision. */
export function sanitizePairedCustomerResult<T>(value: T, token: string): T {
  if (typeof value === "string") return value.split(token).join("") as T;
  if (Array.isArray(value)) return value.map(item => sanitizePairedCustomerResult(item, token)) as T;
  if (!value || typeof value !== "object") return value;
  const result: RecordValue = {};
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === "string" && item === token) continue;
    result[key] = sanitizePairedCustomerResult(item, token);
  }
  return result as T;
}
async function customerSession(station: Station): Promise<PortableWorkstationSession> {
  const token = await draftToken(station);
  const [{ getPublicPosDisplaySettingsByToken }, actions] = await Promise.all([import("@/lib/pos-settings"), import("@/app/pos/actions")]);
  const online = summary(station).staffOnline;
  const [settings, serviceCatalog, snapshot] = await Promise.all([
    getPublicPosDisplaySettingsByToken(token), actions.getCustomerDisplayServiceCatalog(token), online ? actions.getPosLiveDraft(token) : null,
  ]);
  return sanitizePairedCustomerResult({ role: "customer", current: descriptor(station, "customer"), settings, serviceCatalog, snapshot: snapshot?.ok ? snapshot.data : null }, token);
}

async function readPortableWorkstationSession(request?: Request, explicitRole?: "staff" | "customer", expectedCustomer?: unknown, expectedStaff?: unknown): Promise<PortableWorkstationSession> {
  const store = await cookies();
  const requestedRole = explicitRole ?? (request ? new URL(request.url).searchParams.get("role") : null);
  const useCustomer = requestedRole === "customer" || requestedRole !== "staff" && !store.get("kingpos-portable-pos-session")?.value && !!store.get(PORTABLE_WORKSTATION_CUSTOMER_COOKIE)?.value;
  if (useCustomer) {
    const { station } = await customerContext(undefined, expectedCustomer);
    const session = await customerSession(station);
    await customerContext(undefined, expectedCustomer);
    return session;
  }
  let context: StaffContext;
  try { context = await staffContext(request, expectedStaff, true); } catch (error) {
    if (expectedStaff === undefined && error instanceof PortableWorkstationError && error.status === 401) return { role: null, current: null };
    throw error;
  }
  const idSession = context.actor.enrollmentGeneration ? { keyId: context.actor.keyId, generation: context.actor.enrollmentGeneration } : undefined;
  const workstations = await command<PortableWorkstationSummary[]>("list", context.actor);
  if (!context.actor.workstationId) return { role: "staff", current: null, workstations, idSession };
  try {
    const station = await command<Station>("current", context.actor);
    return { role: "staff", current: descriptor(station, "staff"), workstations,pairId:context.accessId, idSession };
  } catch (error) {
    if (error instanceof PortableWorkstationError && [403, 404, 409].includes(error.status)) return { role: "staff", current: null, workstations, attention: error.message, idSession };
    throw error;
  }
}

function isRecord(value: unknown): value is RecordValue { return !!value && typeof value === "object" && !Array.isArray(value); }
function validEvent(kind: PortableWorkstationEventKind, payload: RecordValue) {
  if (kind === "preview") return validWorkstationPreview(payload) && !JSON.stringify(payload).includes('"token"');
  if (kind === "presence") return typeof payload.online === "boolean";
  if (!UUID.test(String(payload.id ?? "")) || typeof payload.cartId !== "string" || !payload.cartId || payload.cartId.length > 128 || typeof payload.revision !== "string" || !payload.revision || payload.revision.length > 128) return false;
  if (kind === "ack") return typeof payload.accepted === "boolean";
  if (kind !== "intent") return false;
  if (payload.kind === "tip") return typeof payload.amount === "number" && Number.isFinite(payload.amount) && payload.amount >= 0 && payload.amount <= 100_000;
  if (payload.kind === "dismiss") return true;
  if (payload.kind === "benefitsChanged") return (payload.domain === "rewards" || payload.domain === "gift") && (UUID.test(String(payload.customerId ?? "")) || payload.domain === "gift" && payload.customerId === null) && (payload.visitId === undefined || UUID.test(String(payload.visitId)));
  return payload.kind === "customer" && isRecord(payload.customer) && typeof payload.customer.id === "string" && typeof payload.customer.name === "string" && payload.customer.name.length <= 200;
}
async function sendEvent(actor: StaffActor | CustomerActor, kind: PortableWorkstationEventKind, payload: RecordValue, messageId?: string) {
  if (!validEvent(kind, payload)) throw new PortableWorkstationError("Invalid workstation event.", 400);
  const station = await command<Station & { replayedAcknowledgement?: WorkstationAck }>("reserveEvent", actor, {
    kind, payload, ...(kind === "intent" ? { ackReplayVersion: 1 } : {}),
  });
  const replay = station.replayedAcknowledgement;
  if (replay) {
    if (kind !== "intent" || !validEvent("ack", replay) || replay.id !== payload.id || replay.cartId !== payload.cartId || replay.revision !== payload.revision) {
      throw new PortableWorkstationError("The customer acknowledgement could not be verified.", 409);
    }
    kind = "ack"; payload = replay;
  }
  // The bearer is never permitted in the customer-facing preview or revision.
  if (JSON.stringify(payload).includes(await draftToken(station))) throw new PortableWorkstationError("Invalid workstation preview.", 400);
  const now = Date.now();
  const unsigned: Omit<PortableWorkstationEnvelope, "signature"> = { version: 1, workstationId: station.id, generation: station.generation, sequence: Number(station.event_sequence), kind,
    messageId: messageId && UUID.test(messageId) ? messageId : randomUUID(), issuedAt: now, expiresAt: now + (kind === "preview" ? 86_400_000 : 30_000), payload };
  const envelope: PortableWorkstationEnvelope = { ...unsigned, signature: sign(null, Buffer.from(portableWorkstationSigningPayload(unsigned)), signingKey()).toString("base64") };
  // A replay reads the fixed outcome. Customer admission never grants ACK writes.
  const committed = replay ? await command<Station>("current", actor) : await command<Station>("commitEvent", actor, { envelope });
  if (replay && (committed.id !== station.id || committed.generation !== station.generation || committed.topic !== station.topic || committed.can_interact === false)) {
    throw new PortableWorkstationError("The customer screen connection changed.", 409);
  }
  const client = serviceClient();
  const channel = client.channel(committed.topic);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let delivered = false;
  try {
    delivered = await Promise.race([
      Promise.resolve().then(() => channel.httpSend("portable-workstation", envelope, { timeout: 1500 })).then(result => result.success === true).catch(() => false),
      new Promise<boolean>(resolve => { timer = setTimeout(() => resolve(false), 1500); }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
    void Promise.resolve().then(() => client.removeChannel(channel)).catch(() => {});
  }
  // SQL has already committed this signed frame. Relay availability cannot
  // undo that commit or turn an intent into a cashier's accepted ACK. The
  // caller receives its exact frame; reconnect reads recover the preview and
  // an exact intent retry can recover only a previously persisted outcome.
  return { envelope, delivery: delivered ? "broadcast" as const : "deferred" as const };
}

async function notifyRetiredChannel(station: Pick<Station, "id" | "generation" | "event_sequence" | "topic">, reason: "replaced" | "revoked" | "handover") {
  const now = Date.now();
  const unsigned: Omit<PortableWorkstationEnvelope, "signature"> = { version: 1, workstationId: station.id, generation: station.generation, sequence: Number(station.event_sequence) + 1,
    kind: "revoked", messageId: randomUUID(), issuedAt: now, expiresAt: now + 30_000, payload: { reason } };
  const envelope = { ...unsigned, signature: sign(null, Buffer.from(portableWorkstationSigningPayload(unsigned)), signingKey()).toString("base64") };
  const client = serviceClient(), channel = client.channel(station.topic);
  try { await channel.httpSend("portable-workstation", envelope); }
  finally { await client.removeChannel(channel); }
}
/** SQL owns the old-topic snapshot. Notification failure cannot undo admission/exit. */
async function notifyRoleRetired(result: RecordValue) {
  const retired = result.retiredStation;
  if (result.replayed === true || !isRecord(retired) || !UUID.test(String(retired.id ?? "")) ||
    !Number.isSafeInteger(retired.generation) || !Number.isSafeInteger(retired.event_sequence) ||
    typeof retired.topic !== "string" || !/^portable-workstation:[a-f0-9]{64}$/.test(retired.topic)) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const notify = async () => {
    const { data, error } = await serviceClient().from("portable_workstations").select("topic").eq("id", retired.id)
      .abortSignal(AbortSignal.timeout(1500)).maybeSingle();
    if (error || !data || data.topic === retired.topic) return;
    await notifyRetiredChannel({ id: String(retired.id), generation: Number(retired.generation),
      event_sequence: Number(retired.event_sequence), topic: retired.topic as string }, "handover");
  };
  try {
    await Promise.race([notify().catch(() => {}), new Promise<void>(resolve => { timer = setTimeout(resolve, 2500); })]);
  } finally { if (timer) clearTimeout(timer); }
}

function checkInVisitSignature(actor: CustomerActor, visitId: string, expiresAt: string) {
  return keyedHash("check-in-visit", JSON.stringify([actor.workstationId, actor.credentialHash, visitId, expiresAt]));
}
async function allowCheckInVisit(actor: CustomerActor, visitId: string, request: Request, startedAt: number) {
  if (!UUID.test(visitId)) throw new PortableWorkstationError("The check-in could not be confirmed. Please enter your phone again.", 409);
  const expiresAt = String(startedAt + CHECK_IN_VISIT_SECONDS * 1000);
  const store = await cookies();
  const name = CHECK_IN_VISIT_COOKIE_PREFIX + visitId + "-" + randomBytes(6).toString("hex");
  // Different phone requests may finish out of order. Each visit retains its
  // own bounded grant; request-start order protects a newer screen's grant.
  const grants = store.getAll().filter(cookie => cookie.name.startsWith(CHECK_IN_VISIT_COOKIE_PREFIX) && cookie.name !== name)
    .map(cookie => ({ name: cookie.name, expiresAt: Number(cookie.value.split(".")[1]) }));
  const retained = [...grants, { name, expiresAt: Number(expiresAt) }].filter(grant => Number.isFinite(grant.expiresAt) && grant.expiresAt > Date.now())
    .sort((left, right) => right.expiresAt - left.expiresAt).slice(0, MAX_CHECK_IN_VISIT_GRANTS);
  for (const grant of grants) if (!retained.some(keep => keep.name === grant.name)) store.delete(grant.name);
  if (retained.some(keep => keep.name === name)) store.set(name, `${visitId}.${expiresAt}.${checkInVisitSignature(actor, visitId, expiresAt)}`, { ...cookieOptions(request), maxAge: Math.max(1, Math.floor((Number(expiresAt) - Date.now()) / 1000)) });
}
async function assertCheckInVisit(actor: CustomerActor, visitId: unknown) {
  const grants = typeof visitId === "string" && UUID.test(visitId) ? (await cookies()).getAll().filter(cookie => cookie.name.startsWith(CHECK_IN_VISIT_COOKIE_PREFIX + visitId + "-")) : [];
  const allowed = grants.some(grant => {
    const [allowedVisit, expiresAt, signature, extra] = grant.value.split(".");
    return allowedVisit === visitId && /^\d{13}$/.test(expiresAt ?? "") && Number(expiresAt) > Date.now() && /^[a-f0-9]{64}$/.test(signature ?? "") && !extra && timingSafeEqual(Buffer.from(signature, "hex"), Buffer.from(checkInVisitSignature(actor, allowedVisit, expiresAt), "hex"));
  });
  if (!allowed) {
    throw new PortableWorkstationError("Confirm your phone number before changing this check-in.", 403);
  }
}
async function runCustomerAction(commandName: string, input: RecordValue, request: Request, windowId?: unknown, expectedCustomer?: unknown) {
  const startedAt = Date.now();
  const { station, actor } = await customerContext(windowId, expectedCustomer);
  if (station.can_interact === false && commandName !== "read") throw new PortableWorkstationError("This customer screen is view only.", 403);
  if(commandName!=="read")await command("assertWindow",actor);
  const staffOnline = summary(station).staffOnline;
  const reportedCheckIn = /^reported-checkin\.(begin|read|cancel|complete|name)$/.test(commandName);
  const assertReportedIdle = (current: Station) => {
    const preview = current.latest_envelope?.payload;
    const receipt = isRecord(preview?.payload) ? preview.payload : null;
    if (preview?.completedAt || receipt && (receipt.customer || Array.isArray(receipt.staffLines) && receipt.staffLines.length > 0 || ["subtotal", "discount", "tax", "tip", "total", "totalBeforeTip"].some(key => Number(receipt[key]) > 0))) throw new PortableWorkstationError("The customer screen changed. Please enter your phone again.", 409);
  };
  if (reportedCheckIn && commandName !== "reported-checkin.cancel") assertReportedIdle(station);
  // Enrollment authorizes the standalone kiosk throughout the day. Only live
  // checkout commands depend on the cashier's lease; signed intents retain the
  // separate online/cart/revision checks in the workstation state machine.
  const args = isRecord(input.args) ? input.args : {};
  const previewCustomer = isRecord(station.latest_envelope?.payload.payload) && isRecord(station.latest_envelope?.payload.payload.customer) ? station.latest_envelope.payload.payload.customer : null;
  const standaloneReward = commandName === "rewards" && input.op === "load" && typeof args.visitId === "string" && (input.balanceOnly === true || input.checkout === undefined && (!staffOnline || !previewCustomer));
  if (standaloneReward) await assertCheckInVisit(actor, args.visitId);
  const standalone = commandName === "phone" && input.localCheckout !== true || commandName === "services" || commandName.startsWith("checkin.receipt.") || reportedCheckIn || standaloneReward;
  if (!standalone && !staffOnline) throw new PortableWorkstationError("The staff POS is disconnected. Please wait for staff to sign in.", 409);
  const lifecycle = await draftLifecycle(station);
  const token = lifecycle.token;
  const actions = await import("@/app/pos/actions");
  const scoped = { ...input, token };
  let checkoutScope: { cartId: string; revision: string; customerId: string | null; visitId?: string } | null = null;
  const benefitCheckout = (commandName === "rewards" && !standaloneReward || commandName === "gift" && input.op !== "appearance");
  async function assertBenefitCheckout(current: Station) {
    const preview = current.latest_envelope?.payload;
    const customer = preview && isRecord(preview.payload) && isRecord(preview.payload.customer) ? preview.payload.customer : null;
    if (!summary(current).staffOnline || lifecycle.status !== "draft" || !preview || preview.cartId !== current.cart_id || preview.revision !== current.revision || preview.busy || preview.completedAt || (commandName !== "gift" && !customer) || customer && !UUID.test(String(customer.id ?? ""))) throw new PortableWorkstationError("Wait for the current customer ticket to finish syncing.", 409);
    const identity = { cartId: String(preview.cartId), revision: String(preview.revision), customerId: customer ? String(customer.id) : null, ...(typeof customer?.visitId === "string" ? { visitId: customer.visitId } : {}) };
    // Old bundled clients omit checkout. Their authority is still this private,
    // server-stored signed preview, never a customer-supplied identity.
    if (input.checkout !== undefined && (!isRecord(input.checkout) || input.checkout.cartId !== identity.cartId || input.checkout.revision !== identity.revision || input.checkout.customerId !== identity.customerId || (input.checkout.visitId ?? null) !== (identity.visitId ?? null))) throw new PortableWorkstationError("The customer ticket changed. Please review it again.", 409);
    if (checkoutScope && JSON.stringify(checkoutScope) !== JSON.stringify(identity)) throw new PortableWorkstationError("The customer ticket changed. Please review it again.", 409);
    if (commandName === "rewards" && args.visitId !== undefined && identity.visitId && args.visitId !== identity.visitId) throw new PortableWorkstationError("This reward belongs to another visit.", 409);
    const cloud = await actions.getPosLiveDraft(token);
    if (!cloud.ok || !cloud.data || cloud.data.status !== "draft" || (cloud.data.customer?.id ?? null) !== identity.customerId || identity.visitId && cloud.data.customer?.visitId !== identity.visitId) throw new PortableWorkstationError("Wait for the current customer ticket to finish syncing.", 409);
    if (commandName === "gift") {
      const session = await serviceClient().from("gift_card_sessions").select("id,customer_id").eq("draft_token", token).order("created_at", { ascending: false }).limit(1).maybeSingle();
      if (session.error) throw new PortableWorkstationError("Gift cards are temporarily unavailable.", 503);
      // gift_card_display selects the latest draft session. Wait for the staff
      // sync to bind it, rather than returning the previous customer's card.
      if (session.data ? (session.data.customer_id ?? null) !== identity.customerId || args.sessionId !== undefined && args.sessionId !== session.data.id : identity.customerId !== null || args.sessionId !== undefined) throw new PortableWorkstationError("Wait for the current gift card ticket to finish syncing.", 409);
    }
    return identity;
  }
  if (benefitCheckout) checkoutScope = await assertBenefitCheckout(station);
  let result: unknown;
  switch (commandName) {
    case "read": result = await actions.getPosLiveDraft(token); break;
    case "phone": {
      if (input.localCheckout === true) {
        const preview = station.latest_envelope?.payload;
        if (!summary(station).staffOnline || !preview || preview.cartId !== input.cartId || preview.revision !== input.revision || preview.busy || preview.completedAt) throw new PortableWorkstationError("The receipt changed. Please enter your phone again.", 409);
        const found = await actions.createLiveDraftCustomer({
          name: typeof input.name === "string" ? input.name.trim() : "", phone: String(input.phone ?? ""), token,
          identityChoice: typeof input.identityChoice === "string" ? input.identityChoice : undefined,
          newCustomer: input.newCustomer === true, requestId: typeof input.requestId === "string" ? input.requestId : undefined,
        });
        if (!found.ok) { result = found; break; }
        if (!found.data) { result = { ok: false, code: "profile_required", error: "Enter your name to continue." }; break; }
        await command("allowCustomer", actor, { cartId: input.cartId, revision: input.revision, customer: found.data });
        const baseline = await actions.getPosLiveDraft(token);
        if (!baseline.ok || !baseline.data) throw new PortableWorkstationError("The receipt is unavailable. Please try again.", 409);
        result = { ok: true, data: { mode: "checkout", visit: null, snapshot: { ...baseline.data, ...(isRecord(preview.payload) ? preview.payload : {}), customer: found.data } } };
      } else {
        // The established reader resets only an expired closed draft. It never
        // clears an active checkout or a receipt still inside its reset window.
        if (lifecycle.status !== "draft") {
          if (lifecycle.status !== "closed" || !lifecycle.resetAt || Date.parse(lifecycle.resetAt) > Date.now()) throw new PortableWorkstationError("The previous receipt is still closing. Please try again shortly.", 409);
          const ready = await actions.getPosLiveDraft(token);
          if (!ready.ok) throw new PortableWorkstationError(sanitizePairedCustomerResult(ready.error, token), 503);
          if (!ready.data || ready.data.status !== "draft") throw new PortableWorkstationError("The previous receipt is still closing. Please try again shortly.", 409);
        }
        result = await actions.submitCustomerDisplayPhone({ ...scoped, checkInOnly: true } as Parameters<typeof actions.submitCustomerDisplayPhone>[0]);
      }
      break;
    }
    case "search": result = await actions.searchCustomerDisplayLiveDraftCustomers(scoped as Parameters<typeof actions.searchCustomerDisplayLiveDraftCustomers>[0]); break;
    case "find": result = await actions.findLiveDraftCustomerByPhone(scoped as Parameters<typeof actions.findLiveDraftCustomerByPhone>[0]); break;
    case "createCustomer": result = await actions.createLiveDraftCustomer(scoped as Parameters<typeof actions.createLiveDraftCustomer>[0]); break;
    case "services":
      await assertCheckInVisit(actor, input.visitId);
      result = await actions.saveCustomerDisplayRequestedServices(scoped as Parameters<typeof actions.saveCustomerDisplayRequestedServices>[0]);
      break;
    // A paired tip/reset must go through the owning cart's validated intent and
    // durable acknowledgment. The cloud draft may lag the live staff preview.
    case "tip": case "reset": throw new PortableWorkstationError("Use the connected receipt to complete this action.", 409);
    case "tipOptions": result = await actions.getCustomerDisplayLiveDraftTipOptions({ token }); break;
    case "activity": result = await actions.touchCustomerDisplayLiveDraftActivity(scoped); break;
    default: {
      if (commandName.startsWith("checkin.receipt.")) await assertCheckInVisit(actor, input.visitId);
      const { runPairedCustomerExtension } = await import("@/lib/portable-workstation-customer-actions");
      const extensionInput = checkoutScope?.visitId && commandName === "rewards" ? { ...input, args: { ...args, visitId: checkoutScope.visitId } } : input;
      const extension = await runPairedCustomerExtension(commandName, extensionInput, token, request);
      if (!extension.handled) throw new PortableWorkstationError("Unknown customer action.", 400);
      result = extension.value;
    }
  }
  // A concurrent replacement may not receive even the response to an old request.
  const fresh = await customerContext(windowId, expectedCustomer);
  if (reportedCheckIn && commandName !== "reported-checkin.cancel") {
    if (fresh.station.draft_id !== station.draft_id || fresh.station.generation !== station.generation) throw new PortableWorkstationError("The customer screen changed. Please enter your phone again.", 409);
    assertReportedIdle(fresh.station);
  }
  if (checkoutScope) {
    if (fresh.station.generation !== station.generation) throw new PortableWorkstationError("The customer screen connection changed.", 409);
    await assertBenefitCheckout(fresh.station);
    if ((commandName === "rewards" && input.op !== "load" || commandName === "gift" && !["read", "appearance"].includes(String(input.op))) && !(isRecord(result) && result.error)) {
      await sendEvent(actor, "intent", { kind: "benefitsChanged", domain: commandName, ...checkoutScope, id: randomUUID() });
    }
  }
  if (["phone", "reported-checkin.complete", "reported-checkin.name"].includes(commandName) && isRecord(result) && result.ok === true && isRecord(result.data) && result.data.mode === "check_in" && isRecord(result.data.visit)) {
    await allowCheckInVisit(actor, String(result.data.visit.id ?? ""), request, startedAt);
  }
  await customerContext(windowId, expectedCustomer);
  return sanitizePairedCustomerResult(result, token);
}

async function runPortableWorkstationRequest(request: Request, input: RecordValue): Promise<unknown> {
  const action = String(input.action ?? "");
  // ID administration is exposed only through the authenticated Owner action.
  // Cached Portable clients must not regain a removed management capability.
  if (["unpair", "code", "removeCustomer", "controlCustomer", "handover", "rename", "revoke", "logout", "signout", "delete", "passcode"].includes(action)) {
    throw new PortableWorkstationError("Open the Owner app to sign out this ID, change its passcode or delete it.", 403);
  }
  if (["customerAction", "intent", "customerAdmission", "releaseCustomerWindow"].includes(action) && input.expectedCustomer === undefined) {
    throw new PortableWorkstationError("Update or reload this customer screen before continuing.", 426);
  }
  if (["heartbeat", "preview", "ack"].includes(action) && input.expectedStaff === undefined) {
    throw new PortableWorkstationError("Update or reload this POS before continuing.", 426);
  }
  const store = await cookies();
  if (action === "ownExit") return exitOwnRole(input);
  if (action === "consumeEntry") return consumeRoleEntry(input);
  if(action==='pairCredentials'){
    if (!supportsPortableSessionProtocol(input.clientProtocol)) {
      throw new PortableWorkstationError(PORTABLE_SESSION_UPGRADE_MESSAGE, 426);
    }
    const accessId=typeof input.accessId==='string'?input.accessId.trim():'';
    if(!/^[a-zA-Z0-9._-]{3,48}$/.test(accessId)||typeof input.passcode!=='string'||!/^\d{4}$/.test(input.passcode))throw new PortableWorkstationError('Enter the pair ID and 4-digit passcode.',400);
    if(typeof input.requestId!=='string'||!UUID.test(input.requestId)||typeof input.secret!=='string'||!/^[a-f0-9]{64}$/.test(input.secret))throw new PortableWorkstationError('Reconnect and try again.',400);
    const modern = input.roleAdmissionVersion === 1;
    if (input.roleAdmissionVersion !== undefined && !modern) throw new PortableWorkstationError("Reload this customer screen before confirming a transfer.", 426);
    const confirm = input.transferConfirm === true;
    if ((input.transferConfirm !== undefined && typeof input.transferConfirm !== "boolean") || confirm && (!modern ||
      !UUID.test(String(input.transferExpectedConnection ?? "")) || !UUID.test(String(input.transferExpectedWorkstation ?? "")) ||
      !Number.isSafeInteger(input.transferExpectedGeneration) || Number(input.transferExpectedGeneration) < 1)) {
      throw new PortableWorkstationError("Confirm the current customer connection before transferring it.", 400);
    }
    const address=request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()||request.headers.get('x-real-ip')||'local';
    if (modern) {
      const admitted = await roleRpc<RecordValue>("admit_portable_customer_role", { p_access_id: accessId, p_passcode: input.passcode,
        p_request: input.requestId, p_secret: input.secret, p_network: keyedHash("pair-network", address), p_confirm: confirm,
        p_expected_connection: confirm ? input.transferExpectedConnection : null,
        p_expected_workstation: confirm ? input.transferExpectedWorkstation : null,
        p_expected_generation: confirm ? input.transferExpectedGeneration : null });
      if (admitted.kind === "transfer_required") return customerTransfer(admitted);
      if (admitted.kind !== "ready" || admitted.role !== "customer" || !isRecord(admitted.data) ||
        !UUID.test(String(admitted.data.id ?? "")) || !/^[a-f0-9]{64}$/.test(String(admitted.handoffNonce ?? ""))) {
        throw new PortableWorkstationError("The customer sign-in could not be confirmed. Reconnect and retry this request.", 503);
      }
      await notifyRoleRetired(admitted);
      const station = admitted.data as Station;
      const session = await customerSession(station);
      const current = await command<Station>("current", { role: "customer", workstationId: station.id, credentialHash: hash(input.secret) });
      assertCustomerSnapshot(current, { workstationId: station.id, generation: station.generation });
      store.set(PORTABLE_WORKSTATION_CUSTOMER_COOKIE, `${station.id}.${input.secret}`, cookieOptions(request));
      return { kind: "ready", role: "customer", entryHandoff: { nonce: String(admitted.handoffNonce) }, data: session } satisfies PortableRoleAdmission;
    }
    const {data,error}=await serviceClient().rpc('enroll_portable_pair_customer',{p_access_id:accessId,p_passcode:input.passcode,p_request:input.requestId,p_secret:input.secret,p_network:keyedHash('pair-network',address)}).abortSignal(AbortSignal.timeout(10000));
    if(error)throw new PortableWorkstationError('This pair could not be checked. Reconnect and try again.',503);
    if(data?.error)throw new PortableWorkstationError(String(data.error).startsWith('This pair already has a Customer screen.')
      ?'This ID already has a customer screen. Open the Owner app to sign out this ID or create another ID.'
      :String(data.error),Number(data.status)||400);
    if(!data||!UUID.test(data.id))throw new PortableWorkstationError('The customer screen could not be connected.',503);
    store.set(PORTABLE_WORKSTATION_CUSTOMER_COOKIE,`${data.id}.${input.secret}`,cookieOptions(request));
    return customerSession(data as Station);
  }
  if(action==='staffAdmission'){
    const {actor}=await staffContext(request, undefined, true);
    if(input.scope!==actor.salonId+':'+actor.keyId||input.generation!==actor.enrollmentGeneration)throw new PortableWorkstationError('This pair session changed. Sign in again.',409);
    return {authorized:true};
  }
  if (action === "pair") {
    // Legacy workstation pairing also reserves a Customer slot. Reject its
    // cached transport before it creates a grant it cannot subsequently use.
    if (!supportsPortableSessionProtocol(input.clientProtocol)) {
      throw new PortableWorkstationError(PORTABLE_SESSION_UPGRADE_MESSAGE, 426);
    }
    if (typeof input.code !== "string" || !/^\d{8}$/.test(input.code.replace(/\s/g, ""))) throw new PortableWorkstationError("Enter the eight-digit pairing code.", 400);
    const attemptSecret = store.get(ATTEMPT_COOKIE)?.value ?? randomBytes(32).toString("hex");
    store.set(ATTEMPT_COOKIE, attemptSecret, cookieOptions(request));
    if(typeof input.requestId!=="string"||!UUID.test(input.requestId)||typeof input.secret!=="string"||!/^[a-f0-9]{64}$/.test(input.secret))throw new PortableWorkstationError("Update this Customer screen to connect safely.",426);
    const secret = input.secret;
    const address = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "local";
    const station = await command<Station>("pair", { role: "pair", attemptHash: keyedHash("pair-browser", attemptSecret), networkHash: keyedHash("pair-network", address) }, { requestId:input.requestId, codeHash: keyedHash("pair-code", input.code.replace(/\s/g, "")), customerHash: hash(secret), label: typeof input.label === "string" ? input.label.trim() : "Customer screen" });
    store.set(PORTABLE_WORKSTATION_CUSTOMER_COOKIE, `${station.id}.${secret}`, cookieOptions(request));
    // Pairing grants only a customer credential. Existing independent staff
    // cookies can coexist when two windows deliberately share a browser profile.
    return customerSession(station);
  }
  if (action === "customerAction") {
    if (!isRecord(input.input ?? {})) throw new PortableWorkstationError("Invalid customer action.", 400);
    return runCustomerAction(String(input.command ?? ""), (input.input ?? {}) as RecordValue, request,input.windowId,input.expectedCustomer);
  }
  if (action === "intent") {
    const { actor } = await customerContext(input.windowId,input.expectedCustomer);
    return sendEvent(actor, "intent", isRecord(input.payload) ? input.payload : {}, typeof input.messageId === "string" ? input.messageId : undefined);
  }
  if (action === "customerAdmission") {
    const {actor}=await customerContext(input.windowId,input.expectedCustomer);
    const station=await command<Station>("claimWindow",actor);
    return { current: { ...descriptor(station, "customer"), latestEnvelope: null,
      waitForWindow: station.customer_hash === actor.credentialHash && station.can_interact !== true } };
  }
  if(action==="releaseCustomerWindow"){
    const {actor}=await customerContext(input.windowId,input.expectedCustomer);return command("releaseWindow",actor);
  }
  if (action === "list" || action === "current") {
    // Retain the POST's staff proof and supplied generation fence before its
    // existing read path; only cookie side effects are suppressed.
    await staffContext(request, input.expectedStaff, true);
    return getPortableWorkstationSession(request);
  }
  const context = await staffContext(request,input.expectedStaff, action !== "create" && action !== "select");
  if (action === "create" || action === "select") {
    let station: Station;
    if (action === "create") {
      const client = createSupabaseServerClient()!;
      const { data, error } = await client.rpc("get_pos_workspace_draft", { p_key: context.actor.keyId, p_signature: context.signature, p_device: context.deviceId });
      if (error || !data?.token) throw new PortableWorkstationError("Open the staff POS before creating a workstation.", 409);
      station = await command<Station>("create", context.actor, { label: input.label, draftToken: data.token });
    } else {
      if (typeof input.workstationId !== "string" || !UUID.test(input.workstationId)) throw new PortableWorkstationError("Choose a workstation.", 400);
      // A staff member in the same POS key may list/select, but only the current
      // writer can read the private channel. The selected record is returned by
      // the transaction; a server-only pre-read supplies the retired topic.
      const old = await serviceClient().from("portable_workstations").select("*").eq("id", input.workstationId).eq("key_id", context.actor.keyId).eq("salon_id", context.actor.salonId).maybeSingle();
      station = await command<Station>("select", context.actor, { workstationId: input.workstationId });
      if (old.data && old.data.topic !== station.topic) await notifyRetiredChannel(old.data as Station, "handover");
    }
    store.set(PORTABLE_WORKSTATION_STAFF_COOKIE, `${station.id}.${context.secret}`, cookieOptions(request));
    return { role: "staff", current: descriptor(station, "staff"), workstations: await command("list", context.actor) };
  }
  if (!context.actor.workstationId) throw new PortableWorkstationError("Create or select a workstation first.", 409);
  if (action === "heartbeat") {
    const station = await command<Station>(input.online === false ? "logout" : "heartbeat", context.actor, input);
    const event = await sendEvent(context.actor, "presence", { online: input.online !== false, staffOnline: input.online !== false });
    return { current: descriptor(station, "staff"), ...event };
  }
  if (action === "preview" || action === "ack") return sendEvent(context.actor, action, isRecord(input.payload) ? input.payload : {}, typeof input.messageId === "string" ? input.messageId : undefined);
  throw new PortableWorkstationError("Unknown workstation action.", 400);
}

/** No Owner cookie is consulted. Every Portable writer must be enrolled. */
export async function assertPortableWorkstationWriter({ keyId, deviceId, token }: { keyId: string; deviceId?: string; token?: string }) {
  const store = await cookies();
  if (!store.get(PORTABLE_WORKSTATION_STAFF_COOKIE)?.value) {
    const raw=createSupabaseServerClient();const key=store.get('kingpos-portable-pos-key-id')?.value;const signature=store.get('kingpos-portable-pos-session')?.value;
    if(raw&&key===keyId&&signature){
      const [mode,admission,legacy]=await Promise.all([raw.rpc('get_portable_connection_policy'),raw.rpc('get_portable_device_admission',{p_key:keyId,p_signature:signature}),raw.rpc('get_pos_portable_access_context',{p_key_id:keyId,p_session_signature:signature})]);
      if(!mode.error&&!admission.error&&!legacy.error&&mode.data?.mode==='prepare'&&!admission.data&&legacy.data?.key_id===keyId)return null;
    }
    throw new PortableWorkstationError("Update Portable and sign in again to finish registering this device. Saved work has been kept.", 401);
  }
  const context = await staffContext();
  if (context.actor.keyId !== keyId || deviceId && context.deviceId !== deviceId) throw new PortableWorkstationError("The workstation belongs to another POS session.", 403);
  const station = await command<Station>("current", context.actor);
  if (token && await draftToken(station) !== token) throw new PortableWorkstationError("This receipt belongs to another workstation.", 409);
  return station;
}
export async function resolvePortableWorkstationDraftState({ keyId, deviceId, liveDraft }: { keyId: string; signature?: string; deviceId?: string; liveDraft: PosLiveDraftView | null }) {
  const station = await assertPortableWorkstationWriter({ keyId, deviceId });
  if (!station) return { pairedWorkstation: false, liveDraft };
  const { getPosLiveDraft } = await import("@/app/pos/actions");
  const result = await getPosLiveDraft(await draftToken(station));
  if (!result.ok || !result.data) throw new PortableWorkstationError("The workstation receipt is unavailable.", 503);
  return { pairedWorkstation: true, liveDraft: result.data };
}
export async function resolvePortableWorkstationDraft(input: { keyId: string; signature?: string; deviceId?: string; liveDraft: PosLiveDraftView | null }) {
  return (await resolvePortableWorkstationDraftState(input)).liveDraft;
}
export async function logoutPortableWorkstationWriter() {
  const store = await cookies();
  if (!store.get(PORTABLE_WORKSTATION_STAFF_COOKIE)?.value) return;
  const context = await staffContext();
  if (context.actor.workstationId) {
    await command("logout", context.actor);
    await sendEvent(context.actor, "presence", { online: false, staffOnline: false });
  }
}

const STATION_DRAFT_RPCS = new Set([
  "sync_pos_portable_draft", "update_pos_portable_live_draft", "update_pos_portable_live_draft_customer",
  "select_pos_portable_customer_visit_for_live_draft", "finalize_pos_portable_live_draft", "submit_pos_portable_receipt", "submit_pos_portable_receipt_and_finalize", "replay_pos_portable_operation",
]);
/** Elevation is restricted to a validated enrolled draft and an exact RPC list. */
export function portableWorkstationRpcClient<T extends NonNullable<ReturnType<typeof createSupabaseServerClient>>>(original: T, context: { keyId: string; deviceId?: string }): T {
  return new Proxy(original, { get(target, property, receiver) {
    if (property !== "rpc") return Reflect.get(target, property, receiver);
    return (name: string, args: RecordValue = {}, options?: RecordValue) => {
      const payload = isRecord(args.p_receipt) ? args.p_receipt : isRecord(args.p_payload) ? args.p_payload : null;
      const token = typeof args.p_token === "string" ? args.p_token : typeof payload?.liveDraftToken === "string" ? payload.liveDraftToken : null;
      if (!token || !STATION_DRAFT_RPCS.has(name)) return target.rpc(name, args, options);
      return (async () => {
        if (args.p_key_id !== context.keyId) throw new PortableWorkstationError("This POS session cannot edit that receipt.", 403);
        const station = await assertPortableWorkstationWriter({ ...context, token });
        return (station ? serviceClient() : target).rpc(name, args, options);
      })();
    };
  } });
}

// Clock/protocol metadata is authority from this server, never from a device.
export async function getPortableWorkstationSession(request?:Request,role?:"staff"|"customer"):Promise<PortableWorkstationSession>{
 const params=request?new URL(request.url).searchParams:null;
 const expected=params&&(params.has('expectedWorkstationId')||params.has('expectedGeneration'))
   ?{workstationId:params.get('expectedWorkstationId'),generation:params.get('expectedGeneration')!==null&&/^\d+$/.test(params.get('expectedGeneration')!)?Number(params.get('expectedGeneration')):null}:undefined;
 const expectedStaff=params&&(params.has('expectedKeyId')||params.has('expectedStaffGeneration'))
   ?{keyId:params.get('expectedKeyId'),generation:params.get('expectedStaffGeneration')}:undefined;
 return {...await readPortableWorkstationSession(request,role,expected,expectedStaff),serverNow:Date.now(),protocolVersion:PORTABLE_SESSION_CLIENT_PROTOCOL};
}
export async function handlePortableWorkstationRequest(request:Request,input:RecordValue):Promise<unknown>{const value=await runPortableWorkstationRequest(request,input);return isRecord(value)?{...value,serverNow:Date.now(),protocolVersion:PORTABLE_SESSION_CLIENT_PROTOCOL}:value;}
export async function prepareOwnerConnectionNotification(keyId:string){
 const {data,error}=await serviceClient().from('portable_workstations').select('*').eq('key_id',keyId).abortSignal(AbortSignal.timeout(8000));
 if(error)throw new PortableWorkstationError('Could not prepare device management.',503);
 return async()=>{for(const station of data??[])await notifyRetiredChannel(station as Station,'revoked').catch(()=>{});};
}

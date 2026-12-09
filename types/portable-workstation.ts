import type { PosLiveDraftView } from "@/types/pos-desk";

export type PortableWorkstationRole = "staff" | "customer";
export type PortableStaffSessionSnapshot = {keyId:string;generation:string};
export type PortableRoleAdmission =
  | { kind: "transfer_required"; role: "staff"; expectedGeneration: string; deviceLabel?: string }
  | { kind: "transfer_required"; role: "customer"; expectedConnection: string; expectedWorkstation: string; expectedGeneration: number; deviceLabel?: string }
  | { kind: "ready"; role: PortableWorkstationRole; entryHandoff: { nonce: string }; data?: PortableWorkstationSession };
export type PortableRoleExitResult = { ok: true; role: PortableWorkstationRole; replayed: boolean };
export type PortableOwnExitRequest =
  | { action: "ownExit"; role: "staff"; requestId: string; expectedStaff: PortableStaffSessionSnapshot; documentId?: string }
  | { action: "ownExit"; role: "customer"; requestId: string; expectedCustomer: { workstationId: string; generation: number }; documentId?: string };
export type PortableEntryAdmissionResult = { authorized: true; role: PortableWorkstationRole; scope: string; generation: string | number };
export type PortableWorkstationEventKind = "preview" | "intent" | "ack" | "presence" | "revoked";
export type PortableWorkstationEnvelope = {
  version: 1;
  workstationId: string;
  generation: number;
  sequence: number;
  kind: PortableWorkstationEventKind;
  messageId: string;
  issuedAt: number;
  expiresAt: number;
  payload: Record<string, unknown>;
  signature: string;
};
export type PortableWorkstationSummary = {
  id: string;
  label: string;
  generation: number;
  customerPaired: boolean;
  staffOnline: boolean;
  canHandover: boolean;
  canInteract?: boolean;
  connections?: { id: string; label: string; canInteract: boolean; lastSeenAt: string }[];
};
export type PortableWorkstationDescriptor = PortableWorkstationSummary & {
  role: PortableWorkstationRole;
  sequence?: number;
  topic: string;
  verificationKey: string;
  latestEnvelope?: PortableWorkstationEnvelope | null;
};
export type PortableWorkstationSession = {
  idSession?:PortableStaffSessionSnapshot;
  pairId?:string;
  serverNow?: number;
  protocolVersion?: number;
  role: PortableWorkstationRole | null;
  current: PortableWorkstationDescriptor | null;
  workstations?: PortableWorkstationSummary[];
  settings?: unknown;
  serviceCatalog?: unknown;
  snapshot?: Omit<PosLiveDraftView, "token"> | null;
  attention?: string;
};
export type PortableWorkstationHeartbeat = {
  dirty: boolean;
  pending: boolean;
  cartId: string | null;
  revision: string | null;
};

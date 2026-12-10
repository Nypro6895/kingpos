import type { PortableSharedDraft } from "@/types/portable-shared-draft";

export type SharedDraftLink = { id: string; revision: number };
type RecoveryPayload = { draft: Record<string, unknown>; lines: unknown[]; customer?: unknown };

export function isSharedRecovery(value: unknown): value is RecoveryPayload {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const payload = value as Record<string, unknown>;
  return Boolean(payload.draft && typeof payload.draft === "object" && !Array.isArray(payload.draft) &&
    Array.isArray(payload.lines) && payload.lines.length <= 200);
}

export function isValidSharedRecovery(value: unknown): boolean {
  if(!isSharedRecovery(value)) return false;
  const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const identity=(id:unknown)=>id==null || id==="" || typeof id==="string" && uuid.test(id);
  const text=(input:unknown,max:number,optional=false)=>optional && input==null || typeof input==="string" && input.length<=max;
  if(![value.draft.customerId,value.draft.customerVisitId,value.draft.sourceBookingId].every(identity)) return false;
  for(const key of ["heldTicket","convertedHeldTicket"]) {
    const link=value.draft[key] as Record<string,unknown>|undefined;
    if(link && (typeof link!=="object" || !identity(link.visitId) || !Number.isSafeInteger(link.revision) || Number(link.revision)<0))return false;
  }
  if(!text(value.draft.customerName,300) || !text(value.draft.customerLookup,500) || !text(value.draft.note,10000))return false;
  if(value.customer!=null) {
    const customer=value.customer as Record<string,unknown>;
    if(typeof customer!=="object" || Array.isArray(customer) || !identity(customer.id) || !identity(customer.visitId) || !text(customer.name,300) || !text(customer.phone,100,true))return false;
  }
  return value.lines.every(entry=>{
    if(!entry || typeof entry!=="object" || Array.isArray(entry))return false;
    const line=entry as Record<string,unknown>;
    return text(line.id,200) && identity(line.staff_id) && identity(line.service_id) && text(line.service_label,500) && text(line.staff_name,300,true) &&
      typeof line.amount==="number" && Number.isFinite(line.amount) && line.amount>=0 && text(line.amount_input,1000) &&
      Array.isArray(line.amount_parts) && line.amount_parts.length<=200 && line.amount_parts.every(amount=>typeof amount==="number" && Number.isFinite(amount) && amount>=0);
  });
}

/** Revision is an envelope field; embedding it in its own payload breaks retry equality. */
export function sharedRecoveryPayload<T extends RecoveryPayload>(value: T): T {
  const draft = { ...value.draft };
  delete draft.sharedDraft;
  delete draft.sharedDraftAttemptId;
  return { ...value, draft };
}

export function recoveryWithSharedLink<T extends RecoveryPayload>(row: PortableSharedDraft): T {
  if (!isSharedRecovery(row.payload) || !["active", "saved"].includes(row.state)) {
    throw new Error("This draft is closed or cannot be opened. Refresh Saved tickets.");
  }
  return { ...row.payload, draft: { ...row.payload.draft, sharedDraft: { id: row.id, revision: row.revision } } } as unknown as T;
}

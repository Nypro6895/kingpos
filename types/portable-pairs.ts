export type PortablePairSummary = {
  id: string;
  accessId: string;
  pairMode?:boolean;
  isActive?:boolean;
  lockRounds?:number;
  failedAttempts?:number;
  lockedUntil?:string|null;
  permanentlyLocked?:boolean;
  legacyCounterCount?:number;
  pos: {label:string;lastSeenAt:string|null}|null;
  customer: {label:string;lastSeenAt:string|null}|null;
  legacyCustomerCount?:number;
  legacy?:boolean;
};
export type PortablePairInput = {
  action: 'list' | 'create' | 'signout' | 'passcode' | 'delete';
  /** Reuse for a retry of the same mutation; never persist the passcode. */
  requestId?: string;
  keyId?: string;
  accessId?: string;
  passcode?: string;
};
export type PortablePairResult = {pairs?:PortablePairSummary[];error?:string;replayed?:boolean};

export type PhoneSecurityInput = {
  phone: string;
  command?: "list";
  purpose?: "change" | "request" | "release" | "dispute" | "lost" | "cancel";
  requestId?: string;
  code?: string;
  challenge?: string;
};
export type PhoneRequest = {
  id: string;
  incoming: boolean;
  state: "review" | "disputed" | "released" | "lost";
  suffix: string;
};
export type PhoneSecurityResult = {
  error: string | null;
  sent?: boolean;
  verified?: boolean;
  challenge?: string;
  requests?: PhoneRequest[];
  canReportLost?: boolean;
  phone?: string | null;
};

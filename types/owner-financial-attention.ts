export type OwnerAttentionItem = {
  item_key: string;
  kind: "closing" | "ticket_change" | "discount" | "checkin" | "gift_sale" | "gift_use" | "reward";
  business_date: string;
  occurred_at: string;
  label: string;
  detail: string;
  target_href: string;
  ignored: boolean;
  difference?: number;
  collected?: number;
  expected?: number;
  facts?: Record<string, unknown>;
  revision?: string;
  acknowledged_at?: string;
  restored_at?: string | null;
  operation_id?: string;
};
export type OwnerAttentionData = {
  salonId: string;
  viewerId: string;
  today: string;
  timezone: string;
  total: number;
  items: OwnerAttentionItem[];
  mode?: "active" | "history";
};
export type OwnerAttentionSelection = { snapshotId: string; count: number; cutoff: string };
export type OwnerAttentionOperation = { operationId: string; ignoredCount: number; undone?: boolean };

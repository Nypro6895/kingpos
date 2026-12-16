export type SalonInfoValues = {
  name: string;
  phone: string;
  address_line1: string;
  address_line2: string;
  city: string;
  state: string;
  postal_code: string;
  business_description: string;
  owner_is_staff: boolean;
};

export type SalonInfoDraft = {
  version: 1;
  accountId: string;
  requestKey: string;
  values: SalonInfoValues;
  createdSalonId?: string;
  uncertain?: boolean;
  claimSalonId?: string;
  legacyKey?: string;
};

export const EMPTY_SALON_INFO: SalonInfoValues = {
  name: "", phone: "", address_line1: "", address_line2: "", city: "", state: "", postal_code: "",
  business_description: "", owner_is_staff: false,
};

export const SALON_INFO_DRAFT_PREFIX = "reylumi:salon-setup:info:";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** An account's saved request key must survive reload and ambiguous delivery. */
export function parseSalonInfoDraft(raw: string | null, accountId: string, legacyScope?: string | null): SalonInfoDraft | null {
  try {
    const draft = JSON.parse(raw ?? "null");
    if (!draft || draft.version !== 1 || draft.accountId !== accountId || !uuid.test(draft.requestKey)
      || !draft.values || typeof draft.values !== "object") return null;
    const values = { ...EMPTY_SALON_INFO };
    for (const field of Object.keys(values) as (keyof SalonInfoValues)[]) {
      if (field === "owner_is_staff") values[field] = draft.values[field] === true;
      else if (typeof draft.values[field] === "string" && draft.values[field].length <= 4000) values[field] = draft.values[field];
      else return null;
    }
    if (draft.createdSalonId && !uuid.test(draft.createdSalonId)) return null;
    return { version: 1, accountId, requestKey: draft.requestKey, values,
      ...(draft.createdSalonId ? { createdSalonId: draft.createdSalonId } : {}),
      ...(draft.uncertain === true ? { uncertain: true } : {}),
      ...(typeof draft.claimSalonId === "string" && uuid.test(draft.claimSalonId) ? { claimSalonId: draft.claimSalonId } : {}),
      ...(legacyScope && draft.legacyKey === `reylumi:salon-create:${legacyScope}` ? { legacyKey: draft.legacyKey } : {}),
    };
  } catch { return null; }
}

type DraftStorage = Pick<Storage, "length" | "key" | "getItem" | "removeItem">;
export function previousSalonInfoDrafts(storage: DraftStorage, scope: string | null | undefined): Array<{ key: string; values: SalonInfoValues }> {
  const found: Array<{ key: string; values: SalonInfoValues }> = [];
  if (!scope) return found;
  try {
      // A hashed scope includes the authenticated viewer, account and grant.
      // Other hashes and the old unscoped web draft have no provable owner here.
      const key = `reylumi:salon-create:${scope}`;
      try {
        const source = JSON.parse(storage.getItem(key) ?? "null");
        if (!source || typeof source !== "object") return found;
        const values = { ...EMPTY_SALON_INFO };
        for (const field of Object.keys(values) as (keyof SalonInfoValues)[]) {
          if (field === "owner_is_staff") values[field] = source[field] === "yes" || source[field] === true;
          else if (typeof source[field] === "string" && source[field].length <= 4000) values[field] = source[field];
        }
        if (values.name || values.phone || values.address_line1) found.push({ key, values });
      } catch { /* One stale legacy entry must not hide the other drafts. */ }
  } catch { /* Browser storage is optional. */ }
  return found;
}

export function clearSalonInfoDrafts(storage: DraftStorage) {
  try {
    for (let i = storage.length - 1; i >= 0; i--) {
      const key = storage.key(i);
      if (key?.startsWith(SALON_INFO_DRAFT_PREFIX)) storage.removeItem(key);
    }
  } catch { /* Browser storage is optional. */ }
}

export function salonInfoForm(values: SalonInfoValues): FormData {
  const form = new FormData();
  for (const [key, value] of Object.entries(values)) form.set(key, typeof value === "boolean" ? value ? "yes" : "no" : value);
  return form;
}

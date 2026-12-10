export const DEFAULT_WORKSPACE_PREFERENCES = {
  showStaff: true, showServices: true, showAddOns: true, showCustomer: true, showTip: true, showDiscount: true,
  idleMinutes: 3, idleWarningSeconds: 60,
  serviceCategoriesEnabled: false,
  serviceCategoryColors: {} as Record<string, string>,
};
export type PosWorkspacePreferences = typeof DEFAULT_WORKSPACE_PREFERENCES;
export const POS_CHECKOUT_BOOLEAN_FIELDS = [
  "showStaff", "showServices", "showAddOns", "showCustomer", "showTip", "showDiscount", "serviceCategoriesEnabled",
] as const;
export const POS_CHECKOUT_IDLE_FIELDS = ["idleMinutes", "idleWarningSeconds"] as const;
export const POS_CHECKOUT_CHANGED_FIELD = "_pos_checkout_changed";
export const POS_CATEGORY_COLOR_PREFIX = "serviceCategoryColor:";
export const POS_TIP_FIELDS = ["tip_suggestion_1", "tip_suggestion_2", "tip_suggestion_3", "tip_suggestion_4"] as const;

export function isPosCheckoutField(name: string) {
  return POS_CHECKOUT_BOOLEAN_FIELDS.some(field => field === name) ||
    POS_CHECKOUT_IDLE_FIELDS.some(field => field === name) ||
    POS_TIP_FIELDS.some(field => field === name) ||
    (name.startsWith(POS_CATEGORY_COLOR_PREFIX) && name.length > POS_CATEGORY_COLOR_PREFIX.length);
}

export function normalizeWorkspacePreferences(value: unknown): PosWorkspacePreferences {
  const input = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const result = { ...DEFAULT_WORKSPACE_PREFERENCES };
  for (const key of POS_CHECKOUT_BOOLEAN_FIELDS)
    if (typeof input[key] === "boolean") result[key] = input[key];
  for (const [key, min, max] of [["idleMinutes", 1, 60], ["idleWarningSeconds", 15, 300]] as const)
    if (Number.isInteger(input[key]) && Number(input[key]) >= min && Number(input[key]) <= max) result[key] = Number(input[key]);
  if (input.serviceCategoryColors && typeof input.serviceCategoryColors === "object" && !Array.isArray(input.serviceCategoryColors)) {
    result.serviceCategoryColors = Object.fromEntries(Object.entries(input.serviceCategoryColors).filter(([name, color]) => name.trim() && typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color)));
  }
  return result;
}

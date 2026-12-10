import {
  normalizeWorkspacePreferences,
  POS_CATEGORY_COLOR_PREFIX,
  POS_CHECKOUT_BOOLEAN_FIELDS,
  POS_CHECKOUT_CHANGED_FIELD,
  POS_CHECKOUT_IDLE_FIELDS,
  POS_TIP_FIELDS,
} from "./pos-workspace-preferences";

function objectValue(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

export function checkoutSettingsValues(
  form: FormData,
  expected: Record<string, unknown>,
  readTipValues: (form: FormData) => number[],
  defaultTips: readonly number[],
): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  const changed = new Set(form.getAll(POS_CHECKOUT_CHANGED_FIELD));
  const earlierForm = changed.size === 0;
  const submitted = (name: string) => earlierForm ? form.has(name) : changed.has(name);
  const earlierPosPage = earlierForm && [...form.keys()].some(name => name.startsWith(POS_CATEGORY_COLOR_PREFIX));
  const preferences = objectValue(expected.workspace_preferences);
  const patch: Record<string, unknown> = {};

  for (const name of POS_CHECKOUT_BOOLEAN_FIELDS) {
    // Before checkout forms identified edited fields, only the POS page
    // rendered the grouping switch. An absent old checkbox is ambiguous.
    if (submitted(name) || (earlierForm && (name !== "serviceCategoriesEnabled" || earlierPosPage))) {
      patch[name] = form.get(name) === "on";
    }
  }
  for (const name of POS_CHECKOUT_IDLE_FIELDS) {
    if (submitted(name)) {
      const candidate = Number(form.get(name));
      patch[name] = normalizeWorkspacePreferences({ [name]: candidate })[name];
    }
  }
  const colors: Record<string, string> = {};
  for (const [name, value] of form.entries()) {
    if (submitted(name) && name.startsWith(POS_CATEGORY_COLOR_PREFIX) &&
        name.length > POS_CATEGORY_COLOR_PREFIX.length && typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value)) {
      colors[name.slice(POS_CATEGORY_COLOR_PREFIX.length)] = value;
    }
  }
  if (Object.keys(colors).length) {
    patch.serviceCategoryColors = { ...objectValue(preferences.serviceCategoryColors), ...colors };
  }
  if (Object.keys(patch).length) {
    values.workspace_preferences = { ...preferences, ...patch };
  }

  if (earlierForm || POS_TIP_FIELDS.some(submitted)) {
    const incoming = readTipValues(form);
    const previous = Array.isArray(expected.tip_suggestions) ? expected.tip_suggestions : defaultTips;
    values.tip_suggestions = earlierForm ? incoming : POS_TIP_FIELDS.map((name, i) =>
      submitted(name) ? incoming[i] : previous[i] ?? defaultTips[i]);
  }
  return values;
}

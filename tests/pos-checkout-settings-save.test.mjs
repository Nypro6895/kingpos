import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";

const built = await build({
  entryPoints: ["lib/pos-checkout-settings-save.ts"],
  bundle: true,
  write: false,
  platform: "node",
  format: "esm",
});
const { checkoutSettingsValues } = await import(
  `data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString("base64")}`
);

const defaults = [5, 10, 15, 20];
const lastRead = {
  tip_suggestions: [0, 12, 18, 120],
  workspace_preferences: {
    serviceCategoriesEnabled: true,
    showServices: false,
    idleMinutes: 4,
    serviceCategoryColors: { Pedicure: "#112233", Archive: "#445566" },
    newerOption: "keep",
  },
};

function checkout(changes, input) {
  const form = new FormData();
  for (const name of changes) form.append("_pos_checkout_changed", name);
  for (const [name, value] of Object.entries(input)) form.set(name, value);
  return checkoutSettingsValues(
    form,
    lastRead,
    values => defaults.map((_, i) => Number(values.get(`tip_suggestion_${i + 1}`))),
    defaults,
  );
}

test("editing one tip leaves the other presets and workspace preferences untouched", () => {
  assert.deepEqual(checkout(["tip_suggestion_2"], {
    tip_suggestion_1: "5",
    tip_suggestion_2: "7",
    tip_suggestion_3: "15",
    tip_suggestion_4: "20",
    showServices: "on",
  }), { tip_suggestions: [0, 7, 18, 120] });
});

test("an explicit unchecked grouping switch and an edited color preserve other checkout fields", () => {
  assert.deepEqual(checkout(["serviceCategoriesEnabled", "serviceCategoryColor:Pedicure"], {
    showServices: "on",
    idleMinutes: "3",
    "serviceCategoryColor:Pedicure": "#abcdef",
  }), {
    workspace_preferences: {
      ...lastRead.workspace_preferences,
      serviceCategoriesEnabled: false,
      serviceCategoryColors: { Pedicure: "#abcdef", Archive: "#445566" },
    },
  });
});

test("an old settings form without category controls cannot clear grouping or colors", () => {
  const result = checkout([], { showStaff: "on", idleMinutes: "10", tip_suggestion_1: "8" });
  assert.equal(result.workspace_preferences.serviceCategoriesEnabled, true);
  assert.deepEqual(result.workspace_preferences.serviceCategoryColors, lastRead.workspace_preferences.serviceCategoryColors);
  assert.equal(result.workspace_preferences.idleMinutes, 10);
});

test("the old POS page can still uncheck grouping when category controls identify its form", () => {
  const result = checkout([], { "serviceCategoryColor:Pedicure": "#abcdef" });
  assert.equal(result.workspace_preferences.serviceCategoriesEnabled, false);
  assert.deepEqual(result.workspace_preferences.serviceCategoryColors, { Pedicure: "#abcdef", Archive: "#445566" });
});

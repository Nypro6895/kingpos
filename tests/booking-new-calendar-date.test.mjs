import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const root = fileURLToPath(new URL("../", import.meta.url));
const dependencyRoot = process.env.REYLUMI_TEST_PROJECT_ROOT || root;
const dependencyRequire = createRequire(path.join(dependencyRoot, "package.json"));
const ts = dependencyRequire("typescript");
const esbuild = dependencyRequire("esbuild");
const relativeSource = "app/bookings/booking-workspace-client.tsx";
const baselineCommit = process.env.REYLUMI_BOOKING_SOURCE_COMMIT;
if (baselineCommit && !/^[0-9a-f]{40}$/.test(baselineCommit)) throw Error("Expected immutable full source commit");
const source = baselineCommit
  ? execFileSync("git", ["show", baselineCommit + ":" + relativeSource], { cwd: root, encoding: "utf8", windowsHide: true })
  : fs.readFileSync(path.join(root, relativeSource), "utf8");
const ast = ts.createSourceFile(relativeSource, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
assert.equal(ast.parseDiagnostics.length, 0, "Actual component TSX must parse");
const allNodes = (node, predicate) => {
  const matches = [];
  const visit = (item) => { if (predicate(item)) matches.push(item); ts.forEachChild(item, visit); };
  visit(node);
  return matches;
};
const attribute = (node, name) => node.attributes.properties.find(item => ts.isJsxAttribute(item) && item.name.getText(ast) === name);
const expression = (node, name) => {
  const value = attribute(node, name)?.initializer;
  assert.ok(value && ts.isJsxExpression(value) && value.expression, "Expected actual JSX " + name);
  return value.expression;
};
const openingNodes = allNodes(ast, node => ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node));
const newButtons = openingNodes.filter(node => {
  const attr = attribute(node, "data-testid")?.initializer;
  return attr && ts.isStringLiteral(attr) && attr.text === "booking-owner-new-appointment";
});
assert.equal(newButtons.length, 1, "One actual Owner + New button");
const newButton = newButtons[0];
assert.equal(newButton.tagName.getText(ast), "button");
let owner = newButton.parent;
while (owner && !ts.isFunctionDeclaration(owner)) owner = owner.parent;
assert.ok(owner?.body, "Owner component function must contain the actual button");
const findFunction = (scope, name) => allNodes(scope, node => ts.isFunctionDeclaration(node) && node.name?.text === name)[0];
const drawer = findFunction(ast, "AppointmentDrawer");
assert.ok(drawer?.body);
const functionExpression = (node, scope) => {
  if (ts.isIdentifier(node)) {
    const declaration = findFunction(scope, node.text);
    assert.ok(declaration, "Resolve actual event binding " + node.text);
    return declaration.getText(ast);
  }
  assert.ok(ts.isArrowFunction(node) || ts.isFunctionExpression(node), "Actual event must be callable");
  return node.getText(ast);
};
const newHandlerSource = functionExpression(expression(newButton, "onClick"), owner);
const requestHandler = findFunction(owner, "openRequest");
assert.ok(requestHandler);
const startDeclaration = allNodes(drawer, node =>
  ts.isVariableDeclaration(node) && ts.isArrayBindingPattern(node.name)
    && node.name.elements[0]?.name?.getText(ast) === "startLocal")[0];
assert.ok(startDeclaration && ts.isCallExpression(startDeclaration.initializer)
  && startDeclaration.initializer.expression.getText(ast) === "useState");
const startStatement = startDeclaration.parent.parent;
const drawerOpenings = allNodes(drawer, node => ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node));
const startInput = drawerOpenings.find(node => {
  const value = attribute(node, "value")?.initializer;
  const type = attribute(node, "type")?.initializer;
  return node.tagName.getText(ast) === "input" && type && ts.isStringLiteral(type)
    && type.text === "datetime-local" && value && ts.isJsxExpression(value)
    && value.expression?.getText(ast) === "startLocal";
});
assert.ok(startInput, "Actual Start input is bound to startLocal");
const manualHandlerSource = functionExpression(expression(startInput, "onChange"), drawer);
const slotButton = drawerOpenings.find(node => {
  if (node.tagName.getText(ast) !== "button") return false;
  const attr = attribute(node, "onClick")?.initializer;
  if (!attr || !ts.isJsxExpression(attr) || !attr.expression || !ts.isArrowFunction(attr.expression)) return false;
  const body = attr.expression.body;
  return ts.isCallExpression(body) && body.expression.getText(ast) === "setStartLocal"
    && body.arguments[0]?.getText(ast) === "slot";
});
assert.ok(slotButton, "Actual suggested-time button must set its selected slot");
const slotHandlerSource = functionExpression(expression(slotButton, "onClick"), drawer);
const dateSource = "app/bookings/owner-agenda-date.ts";
const dateAst = findFunction(ast, "dateParts") ? ast : ts.createSourceFile(dateSource, baselineCommit
  ? execFileSync("git", ["show", baselineCommit + ":" + dateSource], { cwd: root, encoding: "utf8", windowsHide: true })
  : fs.readFileSync(path.join(root, dateSource), "utf8"), ts.ScriptTarget.Latest, true);
const helperSources = ["dateParts", "toLocalInputValue", "todayInTimeZone"].map(name => {
  const file = findFunction(ast, name) ? ast : dateAst;
  const declaration = findFunction(file, name); assert.ok(declaration); return declaration.getText(file).replace(/^export /, "");
}).join("\n");
const transpile = text => ts.transpileModule(text, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  reportDiagnostics: true,
}).outputText;
const timePolicyCode = esbuild.buildSync({
  absWorkingDir: root, entryPoints: ["lib/booking-time-policy.ts"], bundle: true,
  platform: "node", format: "cjs", write: false, logLevel: "silent",
}).outputFiles[0].text;
const baseSettings = {
  same_day_booking_enabled: true, minimum_lead_time_minutes: 120,
  maximum_advance_window_days: 60, slot_interval_minutes: 15,
};
function runtime({ date = "2026-11-25", timezone = "America/Chicago",
  now = "2026-11-24T12:00:00Z", settings = {} } = {}) {
  const instant = Date.parse(now);
  class FixedDate extends Date {
    constructor(...args) { super(...(args.length ? args : [instant])); }
    static now() { return instant; }
  }
  const state = { initialized: false, value: undefined };
  const context = vm.createContext({
    Date: FixedDate, Intl, module: { exports: {} }, exports: {},
    filters: { date, tab: "calendar", dateRange: "day", view: "day" },
    settings: { ...baseSettings, ...settings }, timezone,
  });
  context.setDrawerPrefill = value => { context.prefill = value; };
  context.setShowCreate = value => { context.showCreate = value; };
  context.useState = initial => {
    if (!state.initialized) { state.value = typeof initial === "function" ? initial() : initial; state.initialized = true; }
    return [state.value, value => { state.value = typeof value === "function" ? value(state.value) : value; }];
  };
  vm.runInContext(timePolicyCode, context, { filename: "actual-booking-time-policy.cjs" });
  context.defaultBookingStart = context.module.exports.defaultBookingStart;
  vm.runInContext(transpile(helperSources), context, { filename: "actual-date-helpers.cjs" });
  const compileHandler = (text, label) => vm.runInContext(transpile("(" + text + ")"), context, { filename: label });
  const open = compileHandler(newHandlerSource, "actual-new-button-handler.cjs");
  const request = compileHandler(requestHandler.getText(ast), "actual-request-handler.cjs");
  const change = compileHandler(manualHandlerSource, "actual-start-input-handler.cjs");
  const chooseSlot = compileHandler(slotHandlerSource, "actual-slot-button-handler.cjs");
  const renderCode = transpile("(() => { " + startStatement.getText(ast) + "; return { value: startLocal, change: setStartLocal }; })()");
  const render = () => {
    const value = vm.runInContext(renderCode, context, { filename: "actual-drawer-state-initializer.cjs" });
    context.setStartLocal = value.change;
    return value.value;
  };
  return { context, open, request, render, manual: value => change({ target: { value } }),
    slot: value => { context.slot = value; chooseSlot(); } };
}

test("Owner + New executes its actual JSX event binding and opens the form", () => {
  const app = runtime(); app.open(); assert.equal(app.context.showCreate, true);
  assert.equal(app.render().length, 16);
});
test("fresh New on Tomorrow uses selected Chicago calendar date", () => {
  const app = runtime(); app.open(); assert.equal(app.render(), "2026-11-25T09:00");
});
test("fresh New on another future calendar day follows that date", () => {
  const app = runtime({ date: "2026-11-28" }); app.open(); assert.equal(app.render(), "2026-11-28T09:00");
});
test("selected Chicago calendar day is not replaced by the UTC day", () => {
  const app = runtime({ date: "2026-11-26", now: "2026-11-25T02:00:00Z" });
  app.open(); assert.equal(app.render(), "2026-11-26T09:00");
});
test("selected Honolulu calendar day is independent of UTC today", () => {
  const app = runtime({ timezone: "Pacific/Honolulu", date: "2026-11-25", now: "2026-11-25T04:00:00Z" });
  app.open(); assert.equal(app.render(), "2026-11-25T09:00");
});
test("Today remains available under the shared future-only policy despite a legacy same-day flag", () => {
  const app = runtime({ date: "2026-11-24", settings: { same_day_booking_enabled: false } });
  app.open(); assert.equal(app.render(), "2026-11-24T09:00");
});
test("the next future slot is rounded to the salon interval without a separate lead-time rule", () => {
  const app = runtime({ date: "2026-11-24", now: "2026-11-24T15:07:00Z" });
  app.open(); assert.equal(app.render(), "2026-11-24T09:15");
});
test("a past selected day still clamps to the first policy-valid date", () => {
  const app = runtime({ date: "2026-11-23" }); app.open(); assert.equal(app.render(), "2026-11-24T09:00");
});
test("a future selected date beyond the legacy advance window remains selected", () => {
  const app = runtime({ date: "2026-11-27", settings: { maximum_advance_window_days: 2 } });
  app.open(); assert.equal(app.render(), "2026-11-27T09:00");
});
test("explicit legacy request start remains its supplied local date and time", () => {
  const app = runtime({ settings: { maximum_advance_window_days: 2 } });
  app.request({ requestedStartAt: "2026-12-01T19:45:00Z", customerUserId: "test-customer",
    serviceId: "test-service", staffId: "test-staff", privateNote: "", lookId: null, id: "test-request" });
  assert.equal(app.render(), "2026-12-01T13:45");
  assert.equal(app.context.prefill.sourceReferenceId, "test-request");
});
test("a legacy request without a start keeps its existing Today fallback", () => {
  const app = runtime();
  app.request({ requestedStartAt: null, privateNote: "", lookId: null, id: "test-request" });
  assert.equal(app.render(), "2026-11-24T09:00");
});
test("manual Start input survives calendar context and initializer re-evaluation", () => {
  const app = runtime(); app.open(); app.render(); app.manual("2026-11-30T14:30");
  app.context.filters.date = "2026-11-28"; app.context.prefill = { startLocal: "2026-11-28T09:00" };
  assert.equal(app.render(), "2026-11-30T14:30");
});
test("an explicitly chosen suggested slot survives calendar context changes", () => {
  const app = runtime(); app.open(); app.render(); app.slot("2026-11-25T10:30");
  app.context.filters.date = "2026-11-26";
  assert.equal(app.render(), "2026-11-25T10:30");
});
test("no drawer effect synchronizes a context date over the user's Start draft", () => {
  const effects = allNodes(drawer, node => ts.isCallExpression(node) && node.expression.getText(ast) === "useEffect");
  assert.equal(effects.some(effect => allNodes(effect, node => ts.isCallExpression(node)
    && node.expression.getText(ast) === "setStartLocal").length > 0), false);
});

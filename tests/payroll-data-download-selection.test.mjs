import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

// Execute the actual component and its handlers with synthetic Market responses.
// No server action, SDK client, provider, cookies or network transport is loaded.
const sourceFile = process.env.PAYROLL_DOWNLOAD_SOURCE_FILE
  ?? path.resolve("app/payroll/data-download-panel.tsx");
const code = ts.transpileModule(readFileSync(sourceFile, "utf8"), {
  fileName: "data-download-panel.tsx",
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
const salon = "00000000-0000-4000-8000-000000000022";
const initialStart = "2026-11-16", initialEnd = "2026-11-21";
const name = (category, start = initialStart, end = initialEnd) => `payroll-${category}-${start}-${end}.csv`;
const file = (category, csv, start, end) => ({ name: name(category, start, end), csv });

function fixture(responses) {
  const state = [], calls = [], hooks = [], downloads = [], blobs = new Map(), timers = [], revoked = [];
  let hook = 0, networkAttempts = 0;
  const jsx = (type, props, key) => ({ type, props: props ?? {}, key });
  const dependencies = {
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: Symbol("Fragment") },
    "react": { useState(initial) {
      const index = hook++;
      if (!Object.hasOwn(state, index)) state[index] = initial;
      return [state[index], next => { state[index] = typeof next === "function" ? next(state[index]) : next; }];
    } },
    "@/components/workspace-language": { WorkspaceText: props => props.text },
    "@/app/market/scoped-market-client": { useScopedMarketActions(id) {
      hooks.push(id);
      return { downloadPayrollData: async input => {
        calls.push(JSON.parse(JSON.stringify(input)));
        if (input.categories.some(value => !["financial", "staff", "customers"].includes(value))) {
          return { error: "Choose at least one data category." };
        }
        assert.ok(responses.length, "Unexpected download request");
        return responses.shift();
      } };
    } },
  };
  const exports = {};
  vm.runInNewContext(code, {
    exports, Blob,
    URL: {
      createObjectURL(blob) { const url = `blob:fixture-${blobs.size + 1}`; blobs.set(url, blob); return url; },
      revokeObjectURL(url) { revoked.push(url); },
    },
    document: { createElement(tag) {
      assert.equal(tag, "a");
      return { href: "", download: "", click() { downloads.push({ href: this.href, name: this.download }); } };
    } },
    setTimeout(fn, delay) { timers.push({ fn, delay }); return timers.length; },
    fetch() { networkAttempts++; throw new Error("Network forbidden in Download component fixture"); },
    require(id) { assert.ok(Object.hasOwn(dependencies, id), `Unexpected dependency: ${id}`); return dependencies[id]; },
  }, { filename: sourceFile });
  function render() {
    hook = 0;
    return exports.DataDownloadPanel({ salonId: salon, startDate: initialStart, endDate: initialEnd });
  }
  function nodes(root = render()) {
    const list = [];
    const visit = node => {
      if (Array.isArray(node)) { node.forEach(visit); return; }
      if (!node || typeof node !== "object") return;
      list.push(node); visit(node.props?.children);
    };
    visit(root); return list;
  }
  const inputs = type => nodes().filter(node => node.type === "input" && node.props.type === type);
  return {
    calls, downloads, blobs, timers, revoked, render, nodes,
    select(categories) {
      for (const [index, category] of ["financial", "staff", "customers"].entries()) {
        const input = inputs("checkbox")[index], checked = categories.includes(category);
        if (input.props.checked !== checked) input.props.onChange({ target: { checked } });
      }
    },
    dates(start, end) {
      inputs("date")[0].props.onChange({ target: { value: start } });
      inputs("date")[1].props.onChange({ target: { value: end } });
    },
    async prepare() {
      const form = nodes().find(node => node.type === "form");
      await form.props.onSubmit({ preventDefault() {} });
    },
    async click(filename) {
      const button = nodes().find(node => node.type === "button" && node.key === filename);
      assert.ok(button, `Missing prepared button: ${filename}`);
      assert.equal(button.props.disabled, false);
      await button.props.onClick();
    },
    message() { return nodes().find(node => node.props.role === "status")?.props.children.props.text ?? ""; },
    assertIdle() {
      for (const node of nodes().filter(node => node.type === "button")) assert.equal(node.props.disabled, false);
      assert.equal(networkAttempts, 0);
      assert.ok(hooks.length > 0 && hooks.every(id => id === salon), "Market scope must remain the same salon");
    },
  };
}

test("Staff CSV re-fetches selected categories and downloads the exact fresh file after recorded entries", async () => {
  const staff = name("staff");
  const f = fixture([
    { files: [file("recorded-payments", "old recorded"), file("staff", "stale staff")] },
    { files: [file("recorded-payments", "fresh recorded"), file("recorded-adjustments", "fresh adjustments"), file("staff", "fresh staff")] },
  ]);
  f.select(["staff"]); await f.prepare(); await f.click(staff);
  assert.deepEqual(f.calls, [
    { salonId: salon, start: initialStart, end: initialEnd, categories: ["staff"] },
    { salonId: salon, start: initialStart, end: initialEnd, categories: ["staff"] },
  ]);
  assert.equal(f.downloads.length, 1); assert.equal(f.downloads[0].name, staff);
  const blob = f.blobs.get(f.downloads[0].href);
  assert.equal(await blob.text(), "fresh staff"); assert.equal(blob.type, "text/csv;charset=utf-8");
  assert.equal(f.timers.length, 1); assert.equal(f.timers[0].delay, 1000);
  f.timers[0].fn(); assert.deepEqual(f.revoked, [f.downloads[0].href]); f.assertIdle();
});

for (const category of ["recorded-payments", "recorded-adjustments", "recorded-history-status"]) {
  test(`${category} keeps the selected valid category instead of deriving invalid recorded`, async () => {
    const requested = name(category);
    const f = fixture([
      { files: [file(category, "old data")] },
      { files: [file("financial", "other data first"), file(category, "fresh requested data")] },
    ]);
    f.select(["financial"]); await f.prepare(); await f.click(requested);
    assert.equal(f.calls.length, 2);
    assert.deepEqual(f.calls[1], { salonId: salon, start: initialStart, end: initialEnd, categories: ["financial"] });
    assert.equal(f.downloads.length, 1); assert.equal(f.downloads[0].name, requested);
    assert.equal(await f.blobs.get(f.downloads[0].href).text(), "fresh requested data"); f.assertIdle();
  });
}

test("Customers download retains the current date range, salon and selected categories", async () => {
  const start = "2026-10-01", end = "2026-10-31", customers = name("customers", start, end);
  const f = fixture([
    { files: [file("customers", "old customers", start, end)] },
    { files: [file("customers", "fresh customers", start, end)] },
  ]);
  f.select(["customers"]); f.dates(start, end); await f.prepare(); await f.click(customers);
  assert.deepEqual(f.calls[0], { salonId: salon, start, end, categories: ["customers"] });
  assert.deepEqual(f.calls[1], f.calls[0]);
  assert.equal(f.downloads[0].name, customers);
  assert.equal(await f.blobs.get(f.downloads[0].href).text(), "fresh customers"); f.assertIdle();
});

test("Missing current requested file fails without downloading another CSV", async () => {
  const f = fixture([
    { files: [file("staff", "stale staff")] },
    { files: [file("recorded-payments", "unrelated first file")] },
  ]);
  f.select(["staff"]); await f.prepare(); await f.click(name("staff"));
  assert.equal(f.downloads.length, 0); assert.equal(f.blobs.size, 0);
  assert.equal(f.message(), "Current data could not be downloaded."); f.assertIdle();
});

test("A refreshed download error retains feedback and never uses prepared CSV bytes", async () => {
  const f = fixture([{ files: [file("staff", "stale bytes")] }, { error: "Permissions changed; refresh Payroll." }]);
  f.select(["staff"]); await f.prepare(); await f.click(name("staff"));
  assert.equal(f.downloads.length, 0); assert.equal(f.blobs.size, 0);
  assert.equal(f.message(), "Permissions changed; refresh Payroll."); f.assertIdle();
});

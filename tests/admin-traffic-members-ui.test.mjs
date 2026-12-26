import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { build } from "esbuild";
import ts from "typescript";
import * as react from "react";
import * as jsxRuntime from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import { chromium } from "playwright-core";

const admin = "app/(app)/admin/";
const id = "00000000-0000-4000-8000-000000000001";
function load(file, deps = {}) {
  const code = ts.transpileModule(readFileSync(file, "utf8"), {
    fileName: file, compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports = {};
  new Function("exports", "require", code)(exports, name => name === "react/jsx-runtime" ? jsxRuntime : deps[name] ?? {});
  return exports;
}
const types = load("types/platform-admin.ts"), P = types.PLATFORM_ADMIN_PERMISSIONS;
const actor = { roleSlug: "platform_owner", permissions: [P.access, P.dashboardRead] };
const common = {
  "@/types/platform-admin": types,
  "@/components/experience-page": { withExperiencePage: Page => Page },
  "@/lib/platform-admin/auth": { requirePlatformAdmin: async permission => {
    assert.ok(actor.permissions.includes(permission)); return actor;
  } },
};

test("the server only enables member links with user read permission, and the existing Users page opens the profile even outside page one", async () => {
  const traffic = load(admin + "traffic/page.tsx", {
    ...common, "@/lib/admin-traffic": load("lib/admin-traffic.ts", common),
    "./traffic-dashboard": { TrafficDashboard: () => null },
    "next/navigation": { notFound() { throw new Error("Not an owner"); } },
  });
  assert.equal((await traffic.default()).props.canViewMembers, false);
  actor.permissions.push(P.usersRead);
  assert.equal((await traffic.default()).props.canViewMembers, true);
  actor.roleSlug = "operations_admin";
  await assert.rejects(traffic.default(), /Not an owner/);
  actor.roleSlug = "platform_owner";
  const noop = () => null;
  const workspace = load(admin + "users/users-workspace.tsx", {
    ...common, react, "next/navigation": { useRouter: noop }, "next/link": { default: "a" },
    "@/components/overlay-dismissal": { useTransientOverlay: noop },
    "@/components/use-overlay-viewport": { useOverlayViewport: noop },
    "@/components/feedback-search-form": { FeedbackSearchForm: noop, SearchSubmitButton: noop },
    "@/components/compact-filters": { CompactFilters: noop },
    "../_components/admin-icon": { AdminIcon: noop }, "./users.module.css": { default: {} },
    "@/lib/platform-admin/use-workspace-record": { useWorkspaceNavigationGuard: noop, useWorkspaceRecord: url => {
      assert.equal(url, "/admin/users/workspace?id=" + id);
      return { data: { user: { id, status: "active" }, cases: [], errors: [] } };
    } },
    "./user-drawer-content": { userName: () => "Test Member", UserDrawerContent: ({ tab }) => "Opened " + tab },
  });
  const users = load(admin + "users/page.tsx", {
    ...common, "./users-workspace": workspace, "@/lib/platform-admin/user-identity": { adminIdentityReady: () => true },
    "@/lib/platform-admin/users": { searchPlatformAdminUsers: async () => ({ items: [], page: 1, page_size: 50, total: 0 }) },
  });
  const markup = renderToStaticMarkup(await users.default({ searchParams: Promise.resolve({ user: id, tab: "profile" }) }));
  assert.match(markup, /role="dialog"/);
  assert.match(markup, /id="user-tab-profile" role="tab" aria-selected="true"/);
  assert.match(markup, /Opened profile/);
});

test("online members load on demand, page and refresh safely, and clear on failure, revocation, close and background", async () => {
  const result = await build({
    stdin: { loader: "tsx", resolveDir: process.cwd(), contents: `
      import { createRoot } from "react-dom/client";
      import { TrafficDashboard } from "./app/(app)/admin/traffic/traffic-dashboard";
      const root = createRoot(document.getElementById("app"));
      window.mount = allowed => root.render(<TrafficDashboard canViewMembers={allowed} />);
      window.mount(false);
    ` },
    bundle: true, write: false, jsx: "automatic", format: "iife", platform: "browser",
    plugins: [{ name: "traffic-browser-boundary", setup(builder) {
      builder.onResolve({ filter: /^next\/(link|navigation)$/ }, args => ({ path: args.path, namespace: "fixture" }));
      builder.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
        loader: "tsx", resolveDir: process.cwd(),
        contents: 'export const useRouter = () => ({}); export default function Link({href,prefetch,onNavigate,children}) { return <a href={href} data-prefetch={String(prefetch)} onClick={e => { e.preventDefault(); onNavigate(); }}>{children}</a>; }',
      }));
    } }],
  });
  const executablePath = [process.env.TEST_BROWSER_PATH, chromium.executablePath(),
    "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"].find(path => path && existsSync(path));
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", route => route.abort());
    await page.setContent('<div id="app"></div>');
    await page.evaluate(() => {
      const asOf = "2026-12-26T06:00:00Z";
      const records = Array.from({ length: 51 }, (_, index) => ({
        id: "00000000-0000-4000-8000-" + String(index + 1).padStart(12, "0"), name: "Test Member " + (index + 1),
        channel: "ios", location: "Madison, WI, US", seenAt: "2026-12-26T05:59:20Z",
      }));
      const summary = { members: 51, guests: 25, channels: [], locations: [] };
      const report = { asOf, start: asOf, end: "2026-12-26T07:00:00Z", period: "hour", offset: 0, live: summary,
        history: { ...summary, members: 0, guests: 0 }, buckets: [], canGoBack: false };
      const timers = new Map();
      window.setInterval = (callback, interval) => { timers.set(interval, callback); return interval; };
      window.clearInterval = interval => timers.delete(interval);
      window.tick = interval => timers.get(interval)?.();
      window.requests = []; window.mode = "ok"; window.collecting = true;
      window.fetch = async (path, init) => {
        if (path.startsWith("/api/admin/traffic?")) return Response.json({ report, collecting: window.collecting });
        if (!path.startsWith("/api/admin/traffic/online?offset=")) throw Error("Unexpected request");
        const offset = Number(path.split("=")[1]);
        window.requests.push({ offset, cache: init.cache });
        if (window.mode === "delay") await new Promise(resolve => { window.release = resolve; });
        if (window.mode === "denied") return new Response(null, { status: 403 });
        if (window.mode === "error") return new Response(null, { status: 503 });
        if (window.mode === "stale") return Response.json({ asOf, total: 1, items: [{...records[0], seenAt: "2026-12-26T05:00:00Z"}] });
        const active = window.mode === "empty" ? [] : records;
        return Response.json({ asOf, total: active.length, items: active.slice(offset, offset + 50) });
      };
    });
    await page.addScriptTag({ content: result.outputFiles[0].text });
    const button = name => page.getByRole("button", { name, exact: true });
    const open = button("View signed-in members");
    const first = page.getByRole("link", { name: "Test Member 1", exact: true });
    const panel = page.getByRole("region", { name: "Signed-in members" });
    await page.getByText("Distinct accounts").waitFor();
    assert.equal(await open.count(), 0);
    await page.evaluate(() => window.mount(true)); await open.waitFor();
    assert.equal(await page.locator(".traffic-live button").count(), 1);
    assert.deepEqual(await page.evaluate(() => window.requests), []);
    await open.click(); await first.waitFor();
    assert.equal(await first.getAttribute("href"), "/admin/users?user=" + id + "&tab=profile");
    assert.equal(await first.getAttribute("data-prefetch"), "false");
    assert.equal(await panel.getByRole("link").count(), 50);
    await button("Next members").click(); await page.getByText("Test Member 51", { exact: true }).waitFor();
    assert.deepEqual(await page.evaluate(() => window.requests), [{ offset: 0, cache: "no-store" }, { offset: 50, cache: "no-store" }]);
    await page.evaluate(() => { window.mode = "empty"; window.tick(30_000); });
    await panel.getByText(/No signed-in members/).waitFor();
    await page.evaluate(() => { window.mode = "ok"; window.tick(30_000); }); await first.waitFor();
    for (const mode of ["error", "stale"]) {
      await page.evaluate(value => { window.mode = value; window.tick(30_000); }, mode);
      await panel.getByRole("alert").waitFor(); assert.equal(await first.count(), 0);
      await page.evaluate(() => { window.mode = "ok"; }); await button("Refresh members").click(); await first.waitFor();
    }
    await page.evaluate(() => { window.mode = "delay"; window.tick(30_000); window.dispatchEvent(new Event("reylumi:experience-reset")); });
    await panel.getByRole("alert").waitFor();
    await page.evaluate(() => { window.release(); window.mode = "ok"; }); assert.equal(await first.count(), 0);
    await button("Close member list").click(); await open.click(); await first.waitFor();
    await page.evaluate(() => { window.mode = "denied"; window.tick(30_000); });
    await panel.getByRole("alert").waitFor(); assert.equal(await first.count(), 0);
    await page.evaluate(() => { window.mode = "ok"; }); await button("Close member list").click();
    await open.click(); await first.waitFor(); await first.click(); await panel.waitFor({ state: "detached" });
    await open.click(); await first.waitFor();
    await page.evaluate(() => window.dispatchEvent(new Event("pagehide"))); await panel.waitFor({ state: "detached" });
    await page.evaluate(() => { window.collecting = false; window.dispatchEvent(new Event("pageshow")); });
    await page.getByText(/Collection is off/).waitFor(); assert.equal(await open.count(), 0);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

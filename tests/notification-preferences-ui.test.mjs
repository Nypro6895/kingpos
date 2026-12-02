import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { build } = require("esbuild");
const { chromium } = require("playwright-core");

test("actual settings component: compact tabs/DND, channel persistence, failed save and account-reset retry", { timeout: 60000 }, async () => {
  const content = [
    "import React from 'react';import {createRoot} from 'react-dom/client';import {NotificationPreferencesPanel} from './app/settings/notification-preferences-panel';",
    "window.fixtureLocale=new URLSearchParams(location.search).get('lang')||'vi';",
    "window.fixture={failRead:false,failSave:false,calls:[],rows:[],preferences:{},settings:{inAppEnabled:true,deviceEnabled:true,quietEnabled:false,quietStart:'22:00',quietEnd:'07:00',timeZone:'America/Chicago',morningSummary:true,sensitivePreview:false}};",
    "window.fetch=async(url,options={})=>{const f=window.fixture;if(!options.method||options.method==='GET'){if(f.failRead)return Response.json({error:'Fixture read failure'},{status:503});return Response.json({hasSettings:true,preferences:f.preferences,typePreferences:f.rows,settings:f.settings});}const input=JSON.parse(options.body);f.calls.push(input);if(f.failSave)return Response.json({error:'Fixture save failure'},{status:503});if(input.settings){Object.assign(f.settings,input.settings);return Response.json({ok:true,settings:f.settings});}f.rows=f.rows.filter(r=>r.notification_type!==input.type||r.channel!==input.channel);f.rows.push({notification_type:input.type,channel:input.channel,enabled:input.enabled,salon_id:null});return Response.json({ok:true});};",
    "createRoot(document.getElementById('root')).render(<NotificationPreferencesPanel/>);",
  ].join("\n");
  const compiled = await build({ stdin: { contents: content, resolveDir: process.cwd(), loader: "tsx" }, outfile: "settings-fixture.js",
    bundle: true, write: false, platform: "browser", jsx: "automatic", plugins: [{ name: "fixture", setup(b) {
      b.onResolve({ filter: /^@\/components\/workspace-language$/ }, () => ({ path: "language", namespace: "fixture" }));
      b.onResolve({ filter: /^@\/lib\/native-notifications$/ }, () => ({ path: "native", namespace: "fixture" }));
      b.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({ contents: args.path === "language"
        ? "export const useWorkspaceLocale=()=>window.fixtureLocale==='vi'?'vi-VN':'en-US';export const WorkspaceText=({text})=>text;"
        : "export async function getNativeNotificationStatus(){return {supported:false,authorization:'notDetermined',registered:false}};export const requestNativeNotificationPermission=getNativeNotificationStatus;", loader: "jsx" }));
    } }] });
  const script = compiled.outputFiles.find(file => file.path.endsWith(".js")).text;
  const css = compiled.outputFiles.find(file => file.path.endsWith(".css")).text;
  const server = createServer((request, response) => {
    response.setHeader("Content-Type", "text/html; charset=utf-8");
    response.end("<!doctype html><html><meta name='viewport' content='width=device-width,initial-scale=1'><style>body{font-family:Arial,sans-serif;margin:0;color:#27272a;background:#fafafa}*{box-sizing:border-box}button{border:0;background:none;font:inherit}main{max-width:880px;margin:24px auto;padding:16px;background:white}aside{font-size:12px;color:#71717a;margin-bottom:12px}h1{font-size:21px;margin:0 0 15px}@media(max-width:600px){main{margin:0;padding:14px}}</style><style>" + css + "</style><main><aside>LOCAL FIXTURE · SAMPLE DATA / DỮ LIỆU KIỂM THỬ</aside><h1>" + (request.url?.includes("lang=en") ? "Notifications" : "Thông báo") + "</h1><div id='root'></div></main><script>" + script + "</script></html>");
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  const folder = process.env.NOTIFICATION_SETTINGS_QA_OUTPUT ?? "artifacts/notification-account-center";
  await mkdir(folder, { recursive: true });
  const errors = [];
  try {
    for (const lang of ["vi", "en"]) {
      for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
        const page = await browser.newPage({ viewport });
        page.on("pageerror", error => errors.push(error.message));
        await page.goto("http://127.0.0.1:" + server.address().port + "/?lang=" + lang);
        const phoneReminder = page.getByRole("checkbox", { name: lang === "vi" ? "Nhắc lịch hẹn — Thông báo đẩy" : "Appointment reminders — Push notifications", exact: true });
        await phoneReminder.waitFor(); await page.waitForFunction(() => !document.querySelector('[role="tabpanel"] input').disabled);
        assert.equal(await page.locator("select").count(), 0);
        assert.equal(await page.getByRole("tab").count(), 8);
        assert.equal(await page.getByRole("button", { name: "10pm–7am", exact: true }).count(), 1);
        assert.equal(await page.getByRole("checkbox", { name: lang === "vi" ? "Không làm phiền" : "Do not disturb", exact: true }).isChecked(), false);
        assert.equal(await phoneReminder.isChecked(), true);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        await page.screenshot({ path: folder + "/settings-" + lang + "-" + viewport.width + ".png", fullPage: true });
        await page.getByRole("tab", { name: lang === "vi" ? "Thu nhập & ticket" : "My pay & tickets", exact: true }).click();
        const preview = page.getByRole("checkbox", { name: lang === "vi" ? "Hiện số tiền trên màn hình khóa" : "Show amounts on lock screen", exact: true });
        assert.equal(await preview.isChecked(), false);
        await page.screenshot({ path: folder + "/settings-privacy-" + lang + "-" + viewport.width + ".png", fullPage: true });
        await page.getByRole("tab", { name: lang === "vi" ? "Lịch hẹn" : "Appointments", exact: true }).click();
        if (lang === "vi" && viewport.width === 390) {
          await phoneReminder.click();
          await page.waitForFunction(() => !document.querySelector('input[aria-label="Nhắc lịch hẹn — Thông báo đẩy"]').checked);
          assert.equal(await phoneReminder.isChecked(), false);
          await page.getByRole("tab", { name: "Tương tác", exact: true }).click();
          assert.equal(await page.getByRole("checkbox", { name: "Bình luận và trả lời — Thông báo đẩy", exact: true }).isChecked(), false);
          await page.getByRole("tab", { name: "Lịch hẹn", exact: true }).click();
          assert.equal(await phoneReminder.isChecked(), false);
          await page.evaluate(() => { window.fixture.failSave = true; });
          await phoneReminder.click(); await page.getByRole("alert").waitFor();
          assert.equal(await phoneReminder.isChecked(), false, "failed save cannot change the saved channel");
          await page.evaluate(() => { window.fixture.failRead = true; window.dispatchEvent(new Event("reylumi:experience-reset")); });
          await page.waitForFunction(() => document.querySelector('[role="alert"]')?.textContent.includes("Fixture read failure"));
          assert.equal(await phoneReminder.isDisabled(), true);
          await page.evaluate(() => { window.fixture.failSave = false; window.fixture.failRead = false; });
          await page.getByRole("button", { name: "Thử lại", exact: true }).click();
          await page.waitForFunction(() => !document.querySelector('[role="tabpanel"] input').disabled);
          assert.equal(await phoneReminder.isChecked(), false, "reopen/reset must restore the persisted channel");
          await page.getByRole("button", { name: "10pm–7am", exact: true }).click();
          await page.getByLabel("Bắt đầu không làm phiền", { exact: true }).fill("23:00");
          await page.getByLabel("Kết thúc không làm phiền", { exact: true }).fill("06:30");
          await page.getByRole("button", { name: "Lưu", exact: true }).click();
          await page.getByRole("button", { name: "11pm–6:30am", exact: true }).waitFor();
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
          await page.getByRole("tab", { name: "Thu nhập & ticket", exact: true }).click();
          await preview.click();
          await page.waitForFunction(() => window.fixture.settings.sensitivePreview === true);
          await page.getByRole("checkbox", { name: "Không làm phiền", exact: true }).click();
          await page.waitForFunction(() => window.fixture.settings.quietEnabled === true);
          await page.getByRole("tab", { name: "Bảo mật", exact: true }).click();
          const summary = page.getByRole("checkbox", { name: "Tóm tắt buổi sáng", exact: true });
          assert.equal(await summary.isChecked(), true);
          await summary.click();
          await page.waitForFunction(() => window.fixture.settings.morningSummary === false);
          await page.waitForFunction(() => { const input = document.querySelector('input[aria-label="Tóm tắt buổi sáng"]'); return input && !input.checked && !input.disabled; });
          await page.screenshot({ path: folder + "/settings-summary-vi-390.png", fullPage: true });
        }
        await page.close();
      }
    }
    assert.deepEqual(errors, []);
    await writeFile(folder + "/settings-ui-verification.json", JSON.stringify({ component: "NotificationPreferencesPanel", fixtureOnly: true, viewports: [1280, 390], languages: ["en", "vi"], errors, checks: ["horizontal-tabs", "compact-editable-dnd", "per-channel-off-persists", "failed-save-no-optimistic-lie", "account-reset-failure-retry", "lock-screen-amount-setting-persists", "morning-summary-setting-persists", "no-horizontal-overflow"] }, null, 2));
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});

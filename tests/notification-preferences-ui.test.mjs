import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { build } = require("esbuild");
const { chromium } = require("playwright-core");
const sizes = [[320,568],[360,800],[375,812],[390,844],[414,896],[430,932],[568,320],[800,360],[812,375],[844,390],[896,414],[932,430],
  [768,1024],[820,1180],[1024,1366],[1024,768],[1180,820],[1366,1024],[1280,720],[1366,768],[1440,900],[1920,1080],[900,650]];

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
        : "export async function getNativeNotificationStatus(){return {supported:true,authorization:window.fixture.permission||'notDetermined',registered:false}};export async function requestNativeNotificationPermission(){window.fixture.permission='denied';return getNativeNotificationStatus()}", loader: "jsx" }));
    } }] });
  const script = compiled.outputFiles.find(file => file.path.endsWith(".js")).text;
  const css = await readFile("app/settings/settings-compact-complete.css", "utf8") + "\n" + compiled.outputFiles.find(file => file.path.endsWith(".css")).text;
  const server = createServer((request, response) => {
    response.setHeader("Content-Type", "text/html; charset=utf-8");
    response.end("<!doctype html><html><meta name='viewport' content='width=device-width,initial-scale=1'><style>body{font-family:Arial,sans-serif;margin:0;color:#27272a;background:#fafafa}*{box-sizing:border-box}button{border:0;background:none;font:inherit}main{max-width:880px;margin:24px auto;padding:16px;background:white}aside{font-size:12px;color:#71717a;margin-bottom:12px}h1{font-size:21px;margin:0 0 15px}@media(max-width:600px){main{margin:0;padding:14px}}</style><style>" + css + "</style><main class='settings-compact-v2'><aside>LOCAL FIXTURE · SAMPLE DATA / DỮ LIỆU KIỂM THỬ</aside><h1>" + (request.url?.includes("lang=en") ? "Notifications" : "Thông báo") + "</h1><div id='root'></div></main><script>" + script + "</script></html>");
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
        page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
        await page.goto("http://127.0.0.1:" + server.address().port + "/?lang=" + lang);
        const phoneReminder = page.getByRole("checkbox", { name: lang === "vi" ? "Nhắc lịch hẹn — Thông báo đẩy" : "Appointment reminders — Push notifications", exact: true });
        await phoneReminder.waitFor(); await page.waitForFunction(() => !document.querySelector('[role="tabpanel"] input').disabled);
        assert.equal(await page.locator("select").count(), 0);
        assert.equal(await page.getByRole("tab").count(), 8);
        assert.equal(await page.getByRole("radio").count(), 3);
        assert.equal(await page.locator("input[value=compact]").isChecked(), true, "legacy responses fall back to compact");
        assert.equal(await page.getByRole("button", { name: lang === "vi" ? "22:00–07:00" : "10pm–7am", exact: true }).count(), 1);
        assert.equal(await page.getByRole("checkbox", { name: lang === "vi" ? "Không làm phiền" : "Do not disturb", exact: true }).isChecked(), false);
        assert.equal(await phoneReminder.isChecked(), true);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        await page.screenshot({ path: folder + "/settings-" + lang + "-" + viewport.width + ".png", fullPage: true });
        if (viewport.width === 390) {
          const choose = async mode => {
            await page.locator("input[value=" + mode + "]").click();
            await page.waitForFunction(value => {
              const input = document.querySelector("input[value=" + value + "]");
              return input.checked && !input.disabled;
            }, mode);
          };
          const amount = page.getByRole("checkbox", { name: lang === "vi" ? "Hiện số tiền trên màn hình khóa" : "Show amounts on lock screen", exact: true });
          const sample = page.locator('fieldset [aria-live="polite"]');
          assert.match(await sample.innerText(), /Linh/);
          assert.doesNotMatch(await sample.innerText(), /Emma|Gel manicure/);
          await choose("detail");
          assert.match(await sample.innerText(), /Emma/);
          await amount.click();
          await page.waitForFunction(() => document.querySelector("fieldset").textContent.includes("$40.00"));
          await choose("private");
          assert.equal(await amount.isDisabled(), true);
          assert.equal(await amount.isChecked(), false);
          assert.doesNotMatch(await sample.innerText(), /Emma|Linh|Luna Nails|Gel manicure|\$|26/);
          await page.evaluate(() => window.dispatchEvent(new Event("reylumi:experience-reset")));
          await page.waitForFunction(() => document.querySelector("input[value=private]:checked:enabled"));
          await page.evaluate(() => { window.fixture.failSave = true; });
          await page.locator("input[value=detail]").click();
          await page.getByRole("alert").waitFor();
          assert.equal(await page.locator("input[value=private]").isChecked(), true);
          assert.doesNotMatch(await sample.innerText(), /Emma|Linh/);
          await page.evaluate(() => { window.fixture.failSave = false; });
          await choose("compact");
          assert.equal(await amount.isChecked(), false);
          await page.getByRole("button", { name: lang === "vi" ? "Cho phép" : "Allow", exact: true }).click();
          await page.getByRole("status").filter({ hasText: "iOS" }).waitFor();
          await choose("detail");
          for (const [width,height] of sizes) {
            await page.setViewportSize({ width,height });
            const faults = await page.evaluate(() => ({
              overflow: document.documentElement.scrollWidth > innerWidth,
              clipping: [...document.querySelectorAll("fieldset, fieldset label, [aria-live], .settings-compact-v2 label")].some(element =>
                element.scrollWidth > element.clientWidth + 1 || element.getBoundingClientRect().right > innerWidth + 1),
              smallTaps: [...document.querySelectorAll("label, button")].filter(element => element.getBoundingClientRect().height < 44).map(element => element.textContent),
            }));
            assert.deepEqual(faults, { overflow: false, clipping: false, smallTaps: [] }, lang + " " + width + "×" + height);
            if ([320,390,820,1366].includes(width)) await page.screenshot({ path: folder + "/preview-" + lang + "-" + width + "x" + height + ".png", fullPage: true });
          }
          await page.setViewportSize(viewport);
          await choose("compact");
        }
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
          await page.getByRole("button", { name: "22:00–07:00", exact: true }).click();
          await page.getByLabel("Kết thúc không làm phiền", { exact: true }).fill("22:00");
          assert.equal(await page.getByRole("button", { name: "Lưu", exact: true }).isDisabled(), true);
          await page.getByRole("button", { name: "Hủy", exact: true }).click();
          await page.getByRole("button", { name: "22:00–07:00", exact: true }).click();
          await page.getByLabel("Bắt đầu không làm phiền", { exact: true }).fill("23:00");
          await page.getByLabel("Kết thúc không làm phiền", { exact: true }).fill("06:30");
          await page.getByRole("button", { name: "Lưu", exact: true }).click();
          await page.getByRole("button", { name: "23:00–06:30", exact: true }).waitFor();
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
    await writeFile(folder + "/settings-ui-verification.json", JSON.stringify({ component: "NotificationPreferencesPanel", fixtureOnly: true, viewports: sizes, languages: ["en", "vi"], errors, checks: ["consent-modes", "private-clears-amounts", "native-denied", "horizontal-tabs", "compact-editable-dnd", "per-channel-off-persists", "failed-save-no-optimistic-lie", "account-reset-failure-retry", "lock-screen-amount-setting-persists", "morning-summary-setting-persists", "no-horizontal-overflow"] }, null, 2));
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});

import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import { existsSync, mkdirSync } from "node:fs";
import { createServer } from "node:http";
import { isolatedServerActions } from "./helpers/isolated-client-boundaries.mjs";

const out = "work/salon-setup/hours-screens";
const salonId = "00000000-0000-4000-8000-000000000001";
const rule = (patch = {}) => ({ id: "r", salon_id: salonId, staff_id: null, rule_type: "working", day_of_week: 1, starts_at_local: "09:00", ends_at_local: "19:00", timezone_iana: "America/Chicago", is_active: true, effective_start_date: null, effective_end_date: null, ...patch });
const settings = { id: "settings", salon_id: salonId, booking_enabled: true, online_booking_visible: true, guest_booking_enabled: true,
  confirmation_mode: "request_confirmation", slot_interval_minutes: 15, default_cleanup_buffer_minutes: 0, timezone_iana: "America/Chicago",
  any_professional_enabled: false, auto_assign_enabled: false, split_staff_appointment_enabled: false, same_day_booking_enabled: false,
  cancellation_window_minutes: 360, minimum_lead_time_minutes: 66, maximum_advance_window_days: 180, ticket_creation_mode: "on_service_start",
  reminder_enabled: true, confirmation_email_enabled: false, confirmation_sms_enabled: true };
const weeklyHours = [1, 2, 3, 4, 5, 6].map(dayOfWeek => ({ dayOfWeek, opensAtLocal: "09:00", closesAtLocal: "19:00" }));
const sample = {
  profile: { kind: "salon-profile", salonId, canManage: true, hours: { timeZone: "America/Chicago", weeklyHours,
    specialHours: [{ id: "holiday", localDate: "2099-12-25", status: "closed" }], override: null } },
  booking: { kind: "booking", salonId, canManage: true, settings, setup: {
    staff: [{ id: "offline", display_name: "Offline", is_active: true, online_booking_enabled: false }, { id: "linh", display_name: "Linh", staff_profile_display_name: "Linh", is_active: true, online_booking_enabled: true }, { id: "tracy", display_name: "Tracy", staff_profile_display_name: "Tracy", is_active: true, online_booking_enabled: true }],
    services: [{ id: "gel", name: "Gel manicure", duration_minutes: 45, is_active: true, online_booking_enabled: true }],
    assignments: [{ service_id: "gel", staff_id: "linh", is_active: true, online_bookable: true }],
    availabilityRules: weeklyHours.map((row, index) => rule({ id: "r" + index, day_of_week: row.dayOfWeek })), timeBlocks: [{ staff_id: "linh" }],
    permissions: { canManageAvailability: true }, timezone: "America/Chicago", readinessByStaffId: {},
  } },
};
const contents = `import React,{useState}from'react';import{createRoot}from'react-dom/client';import'./app/salon-setup/salon-setup.css';import{HoursStep}from'./app/salon-setup/hours-step';
function App(){const[busy,setBusy]=useState(false),[message,setMessage]=useState('');const part=new URLSearchParams(location.search).get('part')||'opening';return <main className="su-wizard su-surface"><HoursStep salonId="${salonId}" part={part} formId="hours" busy={busy} setBusy={setBusy} onError={setMessage} onSaved={async()=>{window.qaCompleted++;setMessage('Saved')}}/><p role="alert">{message}</p><button type="submit" form="hours" disabled={busy}>Save and continue</button></main>};createRoot(document.getElementById('root')).render(<App/>);`;
const bundle = await build({ stdin: { contents, loader: "tsx", resolveDir: process.cwd() }, bundle: true, write: false, outdir: "fixture", jsx: "automatic", plugins: [
  { name: "workspace-copy", setup(b) { b.onResolve({ filter: /^@\/components\/workspace-language$/ }, args => ({ path: args.path, namespace: "copy" })); b.onLoad({ filter: /.*/, namespace: "copy" }, () => ({ contents: `export const useWorkspaceLocale=()=>window.qaLocale||'en-US';export const WorkspaceText=({text})=>text;export const useWorkspaceTranslation=()=>x=>x;` })); } }, isolatedServerActions(),
] });
const js = bundle.outputFiles.find(file => file.path.endsWith(".js")).text;
// Use the product's shared shell CSS; only this isolated fixture's outer frame
// differs from the complete shell covered by salon-setup-wizard-ui.test.mjs.
const css = bundle.outputFiles.filter(file => file.path.endsWith(".css")).map(file => file.text).join("\n") + "\n*{box-sizing:border-box}body{margin:0;font:14px Arial}.su-wizard{max-width:1100px;margin:auto;padding:24px}.su-wizard>button{min-height:44px;margin-top:24px;padding:8px 20px}@media(max-width:759px){.su-wizard{padding:16px}}";

test("real HoursStep preserves scoped settings, protects existing exceptions and renders every required viewport", { timeout: 120000 }, async t => {
  mkdirSync(out, { recursive: true });
  const server = createServer((req, res) => { res.setHeader("content-type", (req.url === "/fixture.js" ? "text/javascript" : req.url === "/fixture.css" ? "text/css" : "text/html") + "; charset=utf-8"); res.end(req.url === "/fixture.js" ? js : req.url === "/fixture.css" ? css : '<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script src="/fixture.js"></script>'); });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const executablePath = process.env.TEST_BROWSER_PATH ?? ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"].find(existsSync);
  const browser = await chromium.launch({ executablePath, headless: true });
  async function page(part, scenario = "", viewport = { width: 1440, height: 1000 }) {
    const context = await browser.newContext({ viewport });
    const p = await context.newPage();
    const errors = []; p.on("pageerror", error => errors.push(error.message));
    await p.addInitScript(({ sample, scenario, salonId }) => {
      window.qaProfile = structuredClone(sample.profile); window.qaBooking = structuredClone(sample.booking);
      window.qaCalls = []; window.qaCompleted = 0; window.qaReadCount = 0;
      window.qaScenario = scenario;
      if (scenario === "new-staff") window.qaBooking.setup.availabilityRules = [];
      if (scenario === "dated") window.qaBooking.setup.availabilityRules.push({ ...sample.booking.setup.availabilityRules[0], id: "dated", staff_id: "linh", effective_start_date: "2099-01-01" });
      window.qaCall = async (name, args) => {
        window.qaCalls.push({ name, args: structuredClone(args) });
        if (name === "loadDirectSettings") {
          if (args[1] !== salonId) throw Error("Unscoped read");
          window.qaReadCount++;
          if (window.qaScenario === "load-failure") throw Error("Synthetic load interrupted");
          const value = structuredClone(args[0] === "salon-profile" ? window.qaProfile : window.qaBooking);
          if (window.qaScenario === "stale" && window.qaReadCount > 2 && args[0] === "salon-profile") value.hours.weeklyHours[0].closesAtLocal = "18:00";
          return value;
        }
        if (window.qaScenario === "save-failure") return { ok: false, error: "Synthetic save interrupted" };
        if (name === "saveStaffWeeklyAvailabilityAction") {
          if (args[0].expectedSalonId !== salonId) throw Error("Unscoped staff save");
          window.qaBooking.setup.availabilityRules = window.qaBooking.setup.availabilityRules.filter(row => row.staff_id !== args[0].staffId).concat(args[0].rules.map((row, index) => ({ id: "saved" + index, staff_id: args[0].staffId, salon_id: salonId, is_active: true, day_of_week: row.dayOfWeek, rule_type: row.ruleType, starts_at_local: row.startsAtLocal, ends_at_local: row.endsAtLocal, timezone_iana: row.timezoneIana, effective_start_date: null, effective_end_date: null })));
        } else if (args[0] !== salonId) throw Error("Unscoped write");
        return { ok: true };
      };
    }, { sample, scenario, salonId });
    await p.goto(`${origin}/?part=${part}`);
    if (scenario !== "load-failure") await p.waitForSelector(".su-hours-fieldset");
    return { p, context, errors };
  }
  try {
    await t.test("opening save preserves special hours and blocks stale concurrent edits", async () => {
      const { p, context, errors } = await page("opening");
      await p.getByLabel("Monday · End 1", { exact: true }).fill("18:00");
      await p.getByRole("button", { name: "Save and continue" }).click();
      await p.waitForFunction(() => window.qaCompleted === 1);
      const writes = await p.evaluate(() => window.qaCalls.filter(row => row.name === "saveDirectHours"));
      assert.equal(writes[0].args[1].weeklyHours[0].closesAtLocal, "18:00");
      assert.equal("specialHours" in writes[0].args[1], false); assert.deepEqual(errors, []); await context.close();
      const stale = await page("opening", "stale");
      await stale.p.getByLabel("Monday · End 1", { exact: true }).fill("17:00");
      await stale.p.getByRole("button", { name: "Save and continue" }).click();
      await stale.p.getByRole("alert").filter({ hasText: "changed elsewhere" }).waitFor();
      assert.equal(await stale.p.evaluate(() => window.qaCalls.some(row => row.name === "saveDirectHours")), false); await stale.context.close();
    });
    await t.test("new professionals receive separate reviewed schedules; dated staff rules are not replaced", async () => {
      const { p, context } = await page("shifts", "new-staff");
      await p.getByLabel("Booking shift · Start 1", { exact: true }).fill("10:00");
      await p.getByRole("button", { name: "+ Add time range", exact: true }).last().click();
      await p.getByRole("button", { name: "Save and continue" }).click();
      await p.waitForFunction(() => window.qaCompleted === 1);
      const writes = await p.evaluate(() => window.qaCalls.filter(row => row.name === "saveStaffWeeklyAvailabilityAction"));
      assert.deepEqual(writes.map(row => row.args[0].staffId), ["linh", "tracy"]);
      assert(writes[0].args[0].rules.some(row => row.dayOfWeek === 1 && row.ruleType === "working" && row.startsAtLocal === "10:00"));
      assert(writes[0].args[0].rules.some(row => row.dayOfWeek === 1 && row.ruleType === "break" && row.startsAtLocal === "12:00")); await context.close();
      const dated = await page("shifts", "dated");
      await dated.p.getByText("This professional already has date-specific or overnight hours.", { exact: false }).waitFor();
      await dated.p.getByRole("button", { name: "Save and continue" }).click();
      await dated.p.waitForFunction(() => window.qaCompleted === 1);
      assert.equal(await dated.p.evaluate(() => window.qaCalls.some(row => row.name === "saveStaffWeeklyAvailabilityAction" && row.args[0].staffId === "linh")), false); await dated.context.close();
    });
    await t.test("mobile shifts use the weekly opening-hours rows and keep day/staff drafts through resizing", async () => {
      const { p, context, errors } = await page("shifts", "", { width: 390, height: 844 });
      const week = p.getByRole("group", { name: "Weekly staff booking hours", exact: true });
      await week.waitFor();
      assert.equal(await p.locator(".su-hours-shifts-layout .su-hours-summary").count(), 0, "the complete explanation card is absent on mobile");
      assert.equal(await p.locator(".su-hours-days").count(), 0, "mobile edits every day in its own row instead of day chips");
      assert.equal(await week.locator(":scope > .su-hours-day").count(), 7);
      const monday = p.getByRole("region", { name: "Monday · Booking hours", exact: true });
      await p.getByLabel("Monday · Booking shift · End 1", { exact: true }).fill("12:00");
      await monday.locator(":scope > .su-hours-ranges > .su-hours-add").click();
      await p.getByLabel("Monday · Booking shift · Start 2", { exact: true }).fill("13:00");
      await monday.locator(".su-hours-mobile-breaks > summary").click();
      await monday.locator(".su-hours-mobile-breaks .su-hours-add").click();
      await p.getByLabel("Monday · Break · Start 1", { exact: true }).fill("11:00");
      await p.getByLabel("Monday · Break · End 1", { exact: true }).fill("11:30");
      await p.getByRole("switch", { name: "Works on Tuesday", exact: true }).uncheck();
      await p.getByLabel("Friday · Booking shift · Start 1", { exact: true }).fill("10:30");
      await p.getByRole("combobox", { name: "Professional", exact: true }).selectOption("tracy");
      assert.equal(await p.getByLabel("Monday · Booking shift · End 1", { exact: true }).inputValue(), "19:00", "another professional retains their own week");
      await p.getByRole("combobox", { name: "Professional", exact: true }).selectOption("linh");
      assert.equal(await p.getByLabel("Monday · Booking shift · End 1", { exact: true }).inputValue(), "12:00");
      assert.equal(await p.getByRole("switch", { name: "Works on Tuesday", exact: true }).isChecked(), false);
      await p.setViewportSize({ width: 1440, height: 1000 });
      await p.locator('[data-schedule-view="day"]').waitFor();
      assert.equal(await week.count(), 0); assert.equal(await p.locator(".su-hours-shifts-layout .su-hours-summary").count(), 1);
      assert.equal(await p.getByLabel("Booking shift · End 1", { exact: true }).inputValue(), "12:00");
      assert.equal(await p.getByLabel("Booking shift · Start 2", { exact: true }).inputValue(), "13:00");
      for (const [width,height] of [[844,390],[932,430]]) {
        await p.setViewportSize({ width,height }); await week.waitFor();
        assert.equal(await p.locator(".su-hours-shifts-layout .su-hours-summary").count(), 0);
        assert.equal(await p.getByLabel("Monday · Booking shift · Start 2", { exact: true }).inputValue(), "13:00");
        assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
      }
      await p.setViewportSize({ width: 820, height: 1180 });
      await p.locator('[data-schedule-view="day"]').waitFor();
      assert.equal(await p.locator(".su-hours-shifts-layout .su-hours-summary").count(), 1, "portrait tablet keeps the desktop editor");
      await p.setViewportSize({ width: 390, height: 844 }); await week.waitFor();
      await monday.locator(".su-hours-mobile-breaks > summary").click();
      const touch = await week.evaluate(node => [...node.querySelectorAll('input[type="time"],button,summary,.su-hours-switch')].filter(control => control.getBoundingClientRect().width > 0).map(control => ({ tag: control.tagName, width: control.getBoundingClientRect().width, height: control.getBoundingClientRect().height })));
      assert(touch.every(control => control.width >= 44 && control.height >= 44), JSON.stringify(touch));
      await p.screenshot({ path: `${out}/shifts-week-edited-390.png`, fullPage: true });
      await p.getByRole("button", { name: "Save and continue" }).click(); await p.waitForFunction(() => window.qaCompleted === 1);
      const writes = await p.evaluate(() => window.qaCalls.filter(call => call.name === "saveStaffWeeklyAvailabilityAction"));
      assert.equal(writes.length, 1); assert.equal(writes[0].args[0].staffId, "linh"); assert.equal(writes[0].args[0].expectedSalonId, salonId);
      const rules = writes[0].args[0].rules;
      assert(rules.some(row => row.dayOfWeek === 1 && row.ruleType === "working" && row.startsAtLocal === "13:00"));
      assert(rules.some(row => row.dayOfWeek === 1 && row.ruleType === "break" && row.startsAtLocal === "11:00" && row.endsAtLocal === "11:30"));
      assert(!rules.some(row => row.dayOfWeek === 2 && row.ruleType === "working"));
      assert(rules.some(row => row.dayOfWeek === 2 && row.ruleType === "break" && row.startsAtLocal === "09:00" && row.endsAtLocal === "19:00"), "off days still block inherited shared hours");
      assert(rules.some(row => row.dayOfWeek === 5 && row.startsAtLocal === "10:30"));
      assert.deepEqual(await p.evaluate(() => window.qaBooking.setup.timeBlocks), [{ staff_id: "linh" }]);
      assert.deepEqual(errors, []); await context.close();
      const dated = await page("shifts", "dated", { width: 390, height: 844 });
      await dated.p.getByText("This professional already has date-specific or overnight hours.", { exact: false }).waitFor();
      assert.equal(await dated.p.locator(".su-hours-mobile-shifts").count(), 0);
      assert.equal(await dated.p.locator(".su-hours-shifts-layout .su-hours-summary").count(), 0);
      await dated.p.getByRole("button", { name: "Save and continue" }).click(); await dated.p.waitForFunction(() => window.qaCompleted === 1);
      assert.equal(await dated.p.evaluate(() => window.qaCalls.some(call => call.name === "saveStaffWeeklyAvailabilityAction" && call.args[0].staffId === "linh")), false); await dated.context.close();
    });
    await t.test("booking retry keeps entered values and unrelated configurations", async () => {
      const { p, context, errors } = await page("booking", "save-failure");
      await p.getByLabel("Cleanup after each service (minutes)").fill("15");
      await p.getByRole("switch",{name:/Limit how far ahead/}).check();
      await p.getByLabel("Minimum notice",{exact:true}).fill("4");
      await p.getByLabel("Book up to (days ahead)",{exact:true}).fill("28");
      await p.getByRole("button", { name: "Save and continue" }).click();
      await p.getByRole("alert").filter({ hasText: "Synthetic save interrupted" }).waitFor();
      assert.equal(await p.getByLabel("Cleanup after each service (minutes)").inputValue(), "15");
      await p.evaluate(() => { window.qaScenario = ""; window.qaBooking.settings.cancellation_window_minutes = 777; });
      await p.getByRole("button", { name: "Save and continue" }).click(); await p.waitForFunction(() => window.qaCompleted === 1);
      const saved = await p.evaluate(() => window.qaCalls.filter(row => row.name === "saveDirectBooking").at(-1).args[1]);
      assert.equal(saved.onlineBookingWindowEnabled,true); assert.equal(saved.minimumLeadTimeMinutes,240); assert.equal(saved.maximumAdvanceWindowDays,28);
      assert.equal(saved.defaultCleanupBufferMinutes, 15); assert.equal(saved.cancellationWindowMinutes, 777); assert.equal(saved.autoAssignEnabled, false); assert.equal(saved.ticketCreationMode, "on_service_start"); assert.deepEqual(errors, []); await context.close();
    });
    await t.test("a stale booking window cannot overwrite another owner's newer policy", async () => {
      const {p, context} = await page("booking");
      await p.getByRole("switch",{name:/Limit how far ahead/}).check();
      await p.evaluate(() => { window.qaBooking.settings.online_booking_window_enabled = true; });
      await p.getByRole("button", { name: "Save and continue" }).click();
      await p.getByRole("alert").filter({hasText:"changed in another window"}).waitFor();
      assert.equal(await p.evaluate(() => window.qaCalls.some(row=>row.name==="saveDirectBooking")),false);
      await context.close();
    });
    await t.test("loading failure offers a real retry without losing the owning salon", async () => {
      const { p, context } = await page("opening", "load-failure");
      await p.getByRole("button", { name: "Try again", exact: true }).waitFor(); await p.evaluate(() => { window.qaScenario = ""; }); await p.getByRole("button", { name: "Try again", exact: true }).click(); await p.waitForSelector(".su-hours-fieldset"); await context.close();
    });
    await t.test("all three actual forms fit portrait, landscape, tablet and desktop widths", async () => {
      const dimensions = [[320,568],[360,800],[375,812],[390,844],[414,896],[430,932],[844,390],[768,1024],[820,1180],[1024,768],[1180,820],[1280,800],[1366,768],[1440,1000],[1920,1080],[900,650]];
      for (const part of ["opening", "shifts", "booking"]) {
        const { p, context, errors } = await page(part);
        for (const [width,height] of dimensions) {
          await p.setViewportSize({width,height});
          const bounds = await p.evaluate(() => ({viewport:innerWidth,document:document.documentElement.scrollWidth,overflow:[...document.querySelectorAll('input,select,button')].filter(node=>{const r=node.getBoundingClientRect();return r.width>0&&(r.left<0||r.right>innerWidth+1);}).map(node=>node.outerHTML.slice(0,150))}));
          assert(bounds.document <= width + 1, `${part} overflows at ${width}: ${JSON.stringify(bounds)}`); assert.deepEqual(bounds.overflow, []);
          if ([390,820,1440].includes(width)) await p.screenshot({path:`${out}/${part}-${width}.png`,fullPage:true});
        }
        assert.deepEqual(errors, []); await context.close();
      }
    });
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});

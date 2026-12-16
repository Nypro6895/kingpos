import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import sharp from "sharp";
import jsQR from "jsqr";
import { mkdirSync } from "node:fs";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import postcss from "postcss";
import tailwind from "@tailwindcss/postcss";

const salonId = "11111111-1111-4111-8111-111111111111";
const staffId = "22222222-2222-4222-8222-222222222222";
const expectedUrl = `https://reylumi.com/book/${salonId}?staffId=${staffId}`;
const globalCss = (await postcss([tailwind()]).process(readFileSync("app/globals.css", "utf8"), { from: resolve("app/globals.css") })).css;

async function layoutSnapshot(region, compact = false) {
  return {
    region: await region.boundingBox(),
    copy: await region.getByRole("button", { name: /^(Copy link|Copied)$/ }).boundingBox(),
    ...(compact ? {} : {
      qr: await region.getByRole("button", { name: "QR code", exact: true }).boundingBox(),
      view: await region.getByRole("link", { name: "View page", exact: true }).boundingBox(),
    }),
  };
}

function assertSameLayout(before, after) {
  for (const [element, bounds] of Object.entries(before)) {
    assert.ok(bounds && after[element], `${element} exists before and after copying`);
    for (const edge of ["x", "y", "width", "height"]) {
      assert.ok(Math.abs(bounds[edge] - after[element][edge]) <= 0.5, `${element} ${edge} is stable after copying`);
    }
  }
}

test("staff booking sharing copies the canonical staff URL, recovers denied clipboard and renders a decodable QR", { timeout: 60000 }, async () => {
  const built = await build({
    stdin: { contents: `import React from 'react';import {createRoot} from 'react-dom/client';import {StaffBookingLink} from './components/booking-ui/staff-booking-link';import {staffBookingLinkStatus} from './lib/staff-booking-link';
      const root=createRoot(document.getElementById('root'));
      window.render=(personal=true)=>root.render(<StaffBookingLink salonId='${salonId}' staffId='${staffId}' staffName='Anna' personal={personal} status='Accepting online bookings'/>);window.render();
      window.statuses=[staffBookingLinkStatus({enabled:false}),staffBookingLinkStatus({enabled:true,salonOpen:false}),staffBookingLinkStatus({enabled:true,active:false}),staffBookingLinkStatus({enabled:true,readiness:{ready:true,reasons:[]}}),staffBookingLinkStatus({enabled:true,readiness:{ready:false,reasons:[{code:'no_working_hours',label:'No working hours'}]}})];`, loader: "tsx", resolveDir: process.cwd() },
    bundle: true, write: false, outdir: "fixture", jsx: "automatic", define: { "process.env": "{}" },
    plugins: [{ name: "language-fixture", setup(b) {
      b.onResolve({ filter: /workspace-language$/ }, () => ({ path: "language", namespace: "stub" }));
      b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: "export const WorkspaceText=({text})=>text;export const useWorkspaceTranslation=()=>text=>text;" }));
    } }],
  });
  const script = built.outputFiles.find(file => file.path.endsWith(".js")).text;
  const css = built.outputFiles.find(file => file.path.endsWith(".css")).text;
  mkdirSync("artifacts/staff-booking-links", { recursive: true });
  const browser = await chromium.launch({ executablePath: process.env.TEST_BROWSER_PATH, headless: true });
  try {
    for (const width of [320, 390, 1280]) {
      const page = await browser.newPage({ viewport: { width, height: 844 } });
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.route("http://localhost/", route => route.fulfill({ contentType: "text/html; charset=utf-8", body: `<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${globalCss}body{padding:16px}${css}</style><div id='root'></div>` }));
      await page.goto("http://localhost/");
      await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async value => { window.copied = value; } } }));
      await page.addScriptTag({ content: script });
      const region = page.getByRole("region", { name: "My booking link", exact: true });
      const copy = page.getByRole("button", { name: "Copy link", exact: true });
      const before = await layoutSnapshot(region);
      assert.ok(await copy.locator("svg").count(), "copy action includes its icon");
      const title = await region.getByText("My booking link", { exact: true }).boundingBox();
      assert.ok(Math.abs(title.y + title.height / 2 - (before.copy.y + before.copy.height / 2)) <= 18, "copy action stays beside the title");
      assert.ok(before.qr.y >= before.copy.y + before.copy.height - 1, "secondary actions appear below the copy row");
      await page.screenshot({ path: `artifacts/staff-booking-links/share-${width}-polished.png`, fullPage: true });
      await copy.click();
      assert.equal(await page.evaluate(() => window.copied), expectedUrl);
      const copied = page.getByRole("button", { name: "Copied", exact: true });
      await copied.waitFor();
      assertSameLayout(before, await layoutSnapshot(region));
      assert.equal(await region.locator("p").filter({ hasText: "Link copied." }).count(), 0, "success uses the existing copy action instead of another paragraph");
      await page.screenshot({ path: `artifacts/staff-booking-links/share-${width}-copied-polished.png`, fullPage: true });
      assert.equal(await page.getByRole("link", { name: "View page" }).getAttribute("href"), expectedUrl);
      assert.equal(await page.getByRole("link", { name: "View page" }).getAttribute("target"), "_blank");
      const qrButton = page.getByRole("button", { name: "QR code", exact: true });
      await qrButton.click();
      assert.equal(await qrButton.getAttribute("aria-expanded"), "true");
      const qr = page.getByRole("img", { name: "Book with Anna" });
      const pixels = await sharp(await qr.screenshot()).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      assert.equal(jsQR(new Uint8ClampedArray(pixels.data), pixels.info.width, pixels.info.height)?.data, expectedUrl);
      await qrButton.click();
      assert.equal(await qr.count(), 0);
      await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async () => { throw new Error("Denied"); } } }));
      await copied.click();
      const manual = page.getByRole("textbox", { name: "Booking link", exact: true });
      assert.equal(await manual.inputValue(), expectedUrl);
      await manual.focus();
      assert.equal(await manual.evaluate(input => input.selectionEnd - input.selectionStart), expectedUrl.length);
      for (const control of [region.getByRole("button", { name: /^(Copy link|Copied)$/ }), qrButton, page.getByRole("link", { name: "View page" })]) assert.ok((await control.boundingBox()).height >= 44);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      assert.deepEqual(await page.evaluate(() => window.statuses), ["Off \u00b7 not accepting online bookings", "Salon is not accepting online bookings", "Inactive staff \u00b7 not accepting bookings", "Accepting online bookings", "No working hours"]);
      await page.evaluate(() => window.render(false));
      await page.getByRole("region", { name: "Staff booking link" }).waitFor();
      await page.screenshot({ path: `artifacts/staff-booking-links/share-${width}-manual-polished.png`, fullPage: true });
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally { await browser.close(); }
});

test("staff Book and owner staff booking settings expose the staff-specific link without crowding mobile layouts", { timeout: 60000 }, async () => {
  const built = await build({
    stdin: { contents: `import React from 'react';import {createRoot} from 'react-dom/client';import {StaffScheduleView} from './app/staff/appointments/staff-schedule-view';import {StaffHoursBooking} from './app/settings/staff-hours-booking';
      const readiness={ready:true,reasons:[],staffId:'${staffId}',assignedServiceCount:1,onlineAssignedServiceCount:1,workingRuleCount:1,upcomingBlockCount:0};
      const staff={id:'${staffId}',displayName:'Anna',onlineBookingEnabled:true};
      const data={staff,appointments:[],upcomingCount:0,assignedServices:[],availabilityRules:[],bookingReadiness:readiness,salonBookingStatus:{onlineBookingOpen:true},timeBlocks:[],timezone:'America/Chicago',days:[{date:'2099-10-02',label:'Oct 2'}],view:'list',rangeStart:'2099-10-02',rangeEnd:'2099-10-03',nextAppointmentDays:{appointments:[],hasMore:false},selectedAppointment:null};
      const member={id:'${staffId}',display_name:'Anna',staff_profile_display_name:'Anna',is_active:true,online_booking_enabled:true};
      const setup={services:[{id:'pedi',name:'Spa pedi',is_active:true,online_booking_enabled:true}],assignments:[{staff_id:member.id,service_id:'pedi',is_active:true,online_bookable:true}],readinessByStaffId:{[member.id]:readiness},permissions:{canManageAssignments:true}};
      const root=createRoot(document.getElementById('root'));window.render=(owner=false)=>root.render(owner?<main style={{padding:16,maxWidth:640}}><h2>Anna</h2><StaffHoursBooking salonId='${salonId}' member={member} setup={setup} canManageOnline/></main>:<StaffScheduleView salonId='${salonId}' data={data} params={{date:'2099-10-02'}}/>);window.render();`, loader: "tsx", resolveDir: process.cwd() },
    bundle: true, write: false, outdir: "fixture", jsx: "automatic", define: { "process.env": "{}" },
    plugins: [{ name: "surface-fixture", setup(b) {
      b.onResolve({ filter: /workspace-language$/ }, () => ({ path: "language", namespace: "stub" }));
      b.onResolve({ filter: /workspace-link$|next\/link$/ }, () => ({ path: "link", namespace: "stub" }));
      b.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: "router", namespace: "stub" }));
      b.onResolve({ filter: /experience-scope$/ }, () => ({ path: "scope", namespace: "stub" }));
      b.onResolve({ filter: /^\.\/staff-booking-visit$/ }, () => ({ path: "visit", namespace: "stub" }));
      b.onResolve({ filter: /staff\/appointments\/staff-/ }, args => args.path.endsWith("staff-schedule-view") ? undefined : ({ path: "staff", namespace: "stub" }));
      b.onResolve({ filter: /staff-hours-booking-actions$|booking-setup-guide$/ }, args => ({ path: args.path, namespace: "stub" }));
      b.onLoad({ filter: /.*/, namespace: "stub" }, args => ({ loader: "tsx", resolveDir: process.cwd(), contents: args.path === "language" ? "export const WorkspaceText=({text})=>text;export const useWorkspaceTranslation=()=>text=>text;export const WorkspaceElement=({as:Tag='div',...props})=><Tag {...props}/>;" : args.path === "scope" ? "export const useExperienceScope=()=>({context:{scope:'verified-fixture-staff',viewerId:'fixture-staff'}});" : args.path === "router" ? "export const useRouter=()=>({replace:()=>{},refresh:()=>{},push:()=>{}});" : args.path === "visit" ? "import {createContext} from 'react';export const StaffBookingChangedContext=createContext(()=>{});export const StaffBookingVisit=()=>null;" : args.path === "link" ? "export const WorkspaceLink=props=><a {...props}/>;export default WorkspaceLink;" : args.path === "staff" ? "export const StaffScheduleInteractions=({children})=>children;export const StaffAppointmentStatus=({children})=>children;export const StaffScheduleCalendar=()=> <button className='staff-schedule-tab'>Calendar</button>;export const StaffBookingSettings=()=> <button className='staff-schedule-tab'>Settings</button>;export const StaffCreateAppointment=()=> <button type='button' aria-label='Create appointment' className='staff-create-trigger'><span aria-hidden='true'>＋</span> New</button>;export const StaffConfirmBookingButton=()=>null;export const StaffNoShowButton=()=>null;export const StaffAppointmentActions=()=>null;" : args.path.endsWith("settings-child-pages") ? "export const SettingsDetails=props=><details {...props}/>;" : args.path.endsWith("booking-setup-guide") ? "export const StaffBookingGuide=()=>null;" : "export const saveStaffHoursBooking=()=>{throw Error('Writes disabled in fixture')};" }));
    } }],
  });
  const script = built.outputFiles.find(file => file.path.endsWith(".js")).text;
  const css = built.outputFiles.find(file => file.path.endsWith(".css")).text;
  const surfaceCss = readFileSync("app/staff/appointments/staff-appointments.css", "utf8") + readFileSync("app/booking-setup/booking-setup.css", "utf8") + readFileSync("app/settings/settings-child-pages.css", "utf8") + readFileSync("app/settings/settings-compact-children.css", "utf8");
  const browser = await chromium.launch({ executablePath: process.env.TEST_BROWSER_PATH, headless: true });
  try {
    for (const width of [320, 390, 1280]) {
      const page = await browser.newPage({ viewport: { width, height: 844 } });
      const errors = []; page.on("pageerror", error => errors.push(error.message));
      await page.route("http://localhost/", route => route.fulfill({ contentType: "text/html; charset=utf-8", body: `<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${globalCss}${surfaceCss}${css}</style><div id='root'></div>` }));
      await page.goto("http://localhost/");
      await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { value: { writeText: async value => { window.copied = value; } } }));
      await page.addScriptTag({ content: script });
      for (const owner of [false, true]) {
        if (owner) await page.evaluate(() => window.render(true));
        const region = page.getByRole("region", { name: owner ? "Staff booking link" : "My booking link" });
        await region.waitFor({timeout:5000}).catch(cause=>{assert.deepEqual(errors,[],"Surface fixture must render without browser runtime errors");throw cause;});
        assert.equal(await page.getByText("Accepting online bookings", { exact: true }).count(), 1, "one booking readiness line per surface");
        if (owner) {
          assert.equal(await region.getByText("Accepting online bookings", { exact: true }).count(), 0, "owner status lives under Online booking, not under Booking link");
          assert.equal(await page.getByText("On · Online services assigned", { exact: true }).count(), 0, "owner does not repeat the old online-service status");
        }
        const before = await layoutSnapshot(region, !owner);
        if (!owner) {
          assert.equal(await region.getByRole("button", { name: "QR code", exact: true }).count(), 1, "shipped Staff link retains its accessible QR control");
          assert.equal(await region.getByRole("link", { name: "View page", exact: true }).count(), 1);
        }
        await page.screenshot({ path: `artifacts/staff-booking-links/${owner ? "owner" : "staff"}-${width}-polished.png`, fullPage: true });
        await page.getByRole("button", { name: "Copy link", exact: true }).click();
        await page.getByRole("button", { name: "Copied", exact: true }).waitFor();
        assert.equal(await page.evaluate(() => window.copied), expectedUrl);
        assertSameLayout(before, await layoutSnapshot(region, !owner));
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
        await page.screenshot({ path: `artifacts/staff-booking-links/${owner ? "owner" : "staff"}-${width}-copied-polished.png`, fullPage: true });
      }
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally { await browser.close(); }
});

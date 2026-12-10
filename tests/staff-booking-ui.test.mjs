import {isolatedNextLink} from './helpers/isolated-client-boundaries.mjs';
import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { chromium, webkit } from "playwright-core";
import { mkdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import postcss from "postcss";
import tailwind from "@tailwindcss/postcss";

const artifactDir = "artifacts/staff-booking-links/screenshots";
const fixture = `
import React from 'react';
import {createRoot} from 'react-dom/client';
import {PublicBookingClient} from './app/book/[salonId]/public-booking-client';
const params = new URL(location.href).searchParams;
const staffId = params.get('staff') || 'anna';
window.fixtureMode = params.get('mode') || 'normal';
window.slotRequests = [];
const service=(id,name,price,duration,addons=[],group)=>({id,name,basePrice:price,durationMinutes:duration,addOnIds:addons,isAddOnOnly:!!group,addOnGroup:group,category:'Nails',description:'Details for '+name});
const unavailable=window.fixtureMode==='unavailable';
const data={
 state:'ready',salon:{salonId:'salon',name:'Fixture salon',addressLine1:'8333 West Appleton Avenue, Suite 10',city:'Milwaukee',state:'WI',publicProfileEnabled:true},
 settings:{anyProfessionalEnabled:true,splitStaffAppointmentEnabled:true,guestBookingEnabled:true,confirmationMode:'instant_booking',timezoneIana:'America/Chicago',maximumAdvanceWindowDays:60,minimumLeadTimeMinutes:0,slotIntervalMinutes:5,sameDayBookingEnabled:true},currentUser:null,
 services:[service('pedi','Spa pedi',40,45,['gel','french']),service('mani','Classic manicure',25,30),service('wax','Eyebrow wax',10,15),service('gel','Gel polish',15,15,[],'one'),service('french','French polish',10,10,[],'one')],
 staff:[{id:'anna',displayName:'Anna',avatarUrl:null,jobTitle:'Nail artist'},{id:'lea',displayName:'Lea',avatarUrl:null,jobTitle:'Nail artist'}],
 staffByService:{pedi:['anna','lea'],mani:['anna','lea'],wax:['lea'],gel:['anna'],french:['lea']},
 staffLink:{staffId,available:!unavailable},slots:[],
 initialSelection:{serviceId:null,serviceIds:[],staffId:unavailable?null:staffId,staffMode:unavailable?'any':'specific',date:'2099-10-02',dateExplicit:true,addOnSelections:[],addOnServiceIds:[],initialStep:0,source:'public_profile',inspiration:null}
};
window.fixtureData=data;
createRoot(document.getElementById('root')).render(<PublicBookingClient data={data}/>);
`;

const actions = `
export async function loadPublicBookingSlotsAction(input){
 window.slotRequests.push(structuredClone(input));
 const selection=input.selection;
 if(window.fixtureMode==='full'||(window.fixtureMode==='recovery'&&!selection.findEarliest&&selection.date==='2099-10-02'))return [];
 const date=window.fixtureMode==='recovery'&&selection.findEarliest?'2099-10-03':selection.date;
 return [15,16,17].map(hour=>{
  const startAt=date+'T'+String(hour).padStart(2,'0')+':00:00.000Z';
  let cursor=Date.parse(startAt),order=0;
  const lines=[];
  for(const id of selection.serviceIds||[selection.serviceId]){
   for(const [serviceId,parentServiceId] of [[id,null],...(selection.addOnSelections||[]).filter(x=>x.parentServiceId===id).map(x=>[x.serviceId,id])]){
    const service=window.fixtureData.services.find(s=>s.id===serviceId);
    const lineStart=new Date(cursor).toISOString();cursor+=service.durationMinutes*60000;
    const chosen=selection.staffMode==='specific'?selection.staffId:selection.lineStaffIds?.[order]||'anna';
    lines.push({serviceId,serviceName:service.name,staffId:chosen,staffName:chosen==='lea'?'Lea':'Anna',unitPrice:service.basePrice,durationMinutes:service.durationMinutes,cleanupBufferMinutes:0,displayOrder:order++,lineType:parentServiceId?'add_on':'service',parentServiceId,startAt:lineStart,endAt:new Date(cursor).toISOString()});
   }
  }
  return{date,startAt,endAt:new Date(cursor).toISOString(),label:new Intl.DateTimeFormat('en-US',{hour:'numeric',minute:'2-digit',timeZone:'America/Chicago'}).format(new Date(startAt)),lines};
 });
}
export async function loadPublicBookingAvailabilityHintsAction(input){return input.scopes.map(s=>({key:s.key,startAt:'2099-10-02T15:00:00.000Z'}))}
export async function createPublicBookingAction(input){window.bookingInput=structuredClone(input);return{ok:true,bookingId:'fixture-booking',status:'confirmed',confirmationStatus:'confirmed',message:'Your appointment is confirmed.',accountLinked:false,manageUrl:'/booking/manage/fixture'}}
`;

async function bundle() {
  const output = await build({
    stdin: { contents: fixture, loader: "tsx", resolveDir: process.cwd() },
    bundle: true, write: false, outdir: "fixture", jsx: "automatic",
    define: { "process.env.NEXT_PUBLIC_SUPABASE_URL": JSON.stringify("https://fixture.supabase.test") },
    plugins: [isolatedNextLink(),{ name: "fixture", setup(b) {
      b.onResolve({ filter: /explore-account-actions$/ }, () => ({ path: "account", namespace: "stub" }));
      b.onResolve({ filter: /app\/book\/actions$|public-booking-availability-client$|public-booking-submit-client$|next\/navigation$/ }, args => ({ path: args.path, namespace: "stub" }));
      b.onLoad({ filter: /.*/, namespace: "stub" }, args => ({ contents: args.path === "account"
        ? "export const useExploreAuthenticated=()=>false;"
        : args.path === "next/navigation"
          ? 'export const useSearchParams=()=>new URLSearchParams(location.search);export const usePathname=()=>"/book/salon";export const useRouter=()=>({replace(){}});'
          : actions }));
    } }],
  });
  const globals = (await postcss([tailwind()]).process(readFileSync("app/globals.css", "utf8"), { from: resolve("app/globals.css") })).css;
  return {
    script: output.outputFiles.find(file => file.path.endsWith(".js")).text,
    css: globals + (output.outputFiles.find(file => file.path.endsWith(".css"))?.text ?? ""),
  };
}

async function fixturePage(browser, assets, width, height, query = "") {
  const page = await browser.newPage({ viewport: { width, height } });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("http://staff-booking.test/**", route => {
    if (new URL(route.request().url()).pathname === "/app.js") return route.fulfill({ contentType: "text/javascript", body: assets.script });
    return route.fulfill({ contentType: "text/html", body: `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${assets.css}</style></head><body><div id="root"></div><script src="/app.js"></script></body></html>` });
  });
  await page.route("https://**", route => route.abort());
  await page.goto(`http://staff-booking.test/${query}`);
  return { page, errors };
}

async function capture(page, engine, width, stage) {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${engine}/${width}/${stage}: no horizontal overflow`);
  const button = page.getByTestId("public-booking-next");
  if (await button.count()) {
    const box = await button.boundingBox();
    assert.ok(box.height >= 44, `${stage}: primary touch target`);
    assert.ok(box.y + box.height <= await page.evaluate(() => innerHeight) + 1, `${stage}: primary action remains visible`);
  }
  await page.screenshot({ path: `${artifactDir}/${engine}-${width}-${stage}.png`, fullPage: true });
}

test("personal staff booking keeps one professional through services, add-ons, time and confirmation", { timeout: 180000 }, async () => {
  mkdirSync(artifactDir, { recursive: true });
  const assets = await bundle();
  for (const engine of ["chromium", "webkit"]) {
    const browser = await (engine === "chromium" ? chromium.launch({ executablePath: process.env.TEST_BROWSER_PATH, headless: true }) : webkit.launch({ headless: true }));
    try {
      for (const [width, height] of [[320, 568], [390, 844], [844, 390], [1440, 1000]]) {
        const { page, errors } = await fixturePage(browser, assets, width, height);
        try {
          await page.getByRole("heading", { name: "Choose services", exact: true }).waitFor();
          assert.equal(await page.getByRole("checkbox", { name: "Spa pedi", exact: true }).isChecked(), false);
          assert.equal(await page.getByRole("checkbox", { name: "Eyebrow wax", exact: true }).count(), 0, "another staff's service is hidden");
          assert.equal(await page.getByTestId("public-booking-next").isDisabled(), true);
          await page.getByText("Book with Anna", { exact: true }).waitFor();
          assert.equal(await page.getByTestId("public-booking-stepper").getByRole("button").count(), 3, "services, time and staff, details");
          await capture(page, engine, width, "services");
          await page.getByRole("checkbox", { name: "Spa pedi", exact: true }).check();
          assert.equal(await page.getByRole("radio", { name: "French polish", exact: true }).count(), 0, "another staff's add-on is hidden");
          await page.getByRole("radio", { name: "Gel polish", exact: true }).check();
          await page.getByRole("button", { name: "Done", exact: true }).click();
          await page.getByRole("checkbox", { name: "Classic manicure", exact: true }).check();
          await page.getByTestId("public-booking-next").click();
          await page.getByRole("heading", { name: "Choose time & staff", exact: true }).waitFor();
          assert.equal(await page.getByRole("heading", { name: "Staff preference", exact: true }).count(), 0, "two primary services do not restore staff step");
          await page.getByTestId("public-booking-slot").first().waitFor();
          await capture(page, engine, width, "time");
          assert.ok(await page.evaluate(() => window.slotRequests.length > 0 && window.slotRequests.every(request => request.selection.staffId === "anna" && request.selection.staffMode === "specific")));
          await page.getByRole("button", { name: "Back to previous step", exact: true }).click();
          await page.getByRole("heading", { name: "Choose services", exact: true }).waitFor();
          assert.equal(await page.getByRole("checkbox", { name: "Classic manicure", exact: true }).isChecked(), true);
          await page.getByTestId("public-booking-next").click();
          await page.getByRole("button", { name: "+ Add more", exact: true }).click();
          await page.getByText("Book with Anna", { exact: true }).waitFor();
          assert.equal(await page.getByRole("checkbox", { name: "Eyebrow wax", exact: true }).count(), 0, "Add more preserves staff filter");
          await page.getByTestId("public-booking-next").click();
          await page.getByTestId("public-booking-slot").first().click();
          await page.getByTestId("public-booking-next").click();
          await page.getByRole("heading", { name: "Review & confirm", exact: true }).waitFor();
          const signInHref = await page.getByRole("link", { name: /Sign in to autofill/ }).getAttribute("href");
          const authNext = new URL(signInHref, "http://staff-booking.test").searchParams.get("next");
          assert.equal(new URL(authNext, "http://staff-booking.test").searchParams.get("staffId"), "anna", "sign-in handoff retains personal staff link");
          for (const [name, value] of [["Full name", "Jamie Sample"], ["Phone", "4145550100"], ["Email", "jamie@example.test"]]) await page.getByLabel(name, { exact: false }).fill(value);
          await capture(page, engine, width, "review");
          await page.getByTestId("public-booking-next").click();
          await page.locator("#public-booking-confirmation-title").waitFor();
          assert.deepEqual(await page.evaluate(() => ({ serviceIds: window.bookingInput.serviceIds, staffId: window.bookingInput.staffId, staffMode: window.bookingInput.staffMode, addOns: window.bookingInput.addOnSelections })), { serviceIds: ["pedi", "mani"], staffId: "anna", staffMode: "specific", addOns: [{ parentServiceId: "pedi", serviceId: "gel" }] });
          assert.deepEqual(errors, []);
        } finally { await page.close(); }
      }
    } finally { await browser.close(); }
  }
});

test("personal link draft recovery, explicit staff change and unavailable-time recovery stay scoped", { timeout: 120000 }, async () => {
  const assets = await bundle();
  for (const engine of ["chromium", "webkit"]) {
    const browser = await (engine === "chromium" ? chromium.launch({ executablePath: process.env.TEST_BROWSER_PATH, headless: true }) : webkit.launch({ headless: true }));
    try {
      const { page, errors } = await fixturePage(browser, assets, 390, 844);
      try {
        await page.getByRole("checkbox", { name: "Spa pedi", exact: true }).check();
        await page.getByRole("button", { name: "Done", exact: true }).click();
        await page.getByTestId("public-booking-next").click();
        await page.getByTestId("public-booking-slot").first().waitFor();
        await page.waitForFunction(() => Object.keys(sessionStorage).some(key => key.startsWith("kingpos.publicBookingDraft.v3.") && JSON.parse(sessionStorage.getItem(key)).selectedServiceIds.includes("pedi")));
        await page.reload();
        await page.getByRole("heading", { name: "Choose time & staff", exact: true }).waitFor();
        await page.getByText("Book with Anna", { exact: true }).waitFor();
        await page.getByRole("button", { name: "View other staff", exact: true }).click();
        await page.getByRole("heading", { name: "Choose time & staff", exact: true }).waitFor();
        await page.getByRole("button", { name: "+ Add more", exact: true }).click();
        await page.getByRole("checkbox", { name: "Eyebrow wax", exact: true }).waitFor();
        assert.equal(await page.getByText("Book with Anna", { exact: true }).count(), 0);
        await capture(page, engine, 390, "other-staff");
        await page.reload();
        await page.getByRole("checkbox", { name: "Eyebrow wax", exact: true }).waitFor();
        assert.equal(await page.getByRole("checkbox", { name: "Spa pedi", exact: true }).isChecked(), true, "explicit staff release and draft survive reload");
        await page.goto("http://staff-booking.test/?staff=lea");
        await page.getByText("Book with Lea", { exact: true }).waitFor();
        assert.equal(await page.getByRole("checkbox", { name: "Spa pedi", exact: true }).isChecked(), false, "another staff link does not inherit Anna's draft");
        assert.equal(await page.getByTestId("public-booking-next").isDisabled(), true);
        await page.goto("http://staff-booking.test/?mode=unavailable");
        await page.getByRole("heading", { name: "This staff member is not accepting online bookings", exact: true }).waitFor();
        assert.equal(await page.getByRole("link", { name: /Book with salon/ }).getAttribute("href"), "/book/salon");
        assert.equal(await page.getByTestId("public-booking-next").count(), 0);
        await capture(page, engine, 390, "staff-unavailable");
        // Use a clean draft for each availability case; no server booking is made.
        await page.evaluate(() => sessionStorage.clear());
        await page.goto("http://staff-booking.test/?mode=recovery");
        await page.getByRole("checkbox", { name: "Spa pedi", exact: true }).check();
        await page.getByRole("button", { name: "Done", exact: true }).click();
        await page.getByTestId("public-booking-next").click();
        await page.getByText("No available times on this date.", { exact: true }).waitFor();
        await page.getByRole("button", { name: "Find first available", exact: true }).click();
        await page.getByTestId("public-booking-slot").first().waitFor();
        assert.equal(await page.getByLabel("Choose another date", { exact: true }).inputValue(), "2099-10-03");
        assert.ok(await page.evaluate(() => window.slotRequests.some(request => request.selection.findEarliest) && window.slotRequests.every(request => request.selection.staffId === "anna" && request.selection.staffMode === "specific")));
        await capture(page, engine, 390, "first-available");
        await page.evaluate(() => sessionStorage.clear());
        await page.goto("http://staff-booking.test/?mode=full");
        await page.getByRole("checkbox", { name: "Spa pedi", exact: true }).check();
        await page.getByRole("button", { name: "Done", exact: true }).click();
        await page.getByTestId("public-booking-next").click();
        await page.getByRole("button", { name: "Find first available", exact: true }).click();
        await page.getByText("No available times in the current booking window.", { exact: true }).waitFor();
        assert.equal(await page.getByTestId("public-booking-next").isDisabled(), true);
        await page.getByText("Book with Anna", { exact: true }).waitFor();
        await page.getByRole("button", { name: "View other staff", exact: true }).waitFor();
        await capture(page, engine, 390, "no-future-times");
        assert.deepEqual(errors, []);
      } finally { await page.close(); }
    } finally { await browser.close(); }
  }
});

import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import { existsSync } from "node:fs";

const browserPath = process.env.TEST_BROWSER_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe";

test("salon setup team/services preserve existing authority, drafts and partial-save recovery", { timeout: 90000, skip: !existsSync(browserPath) }, async () => {
  const source = `
    import React,{useState} from 'react';import{createRoot}from'react-dom/client';
    import{StaffStep}from'./app/salon-setup/staff-step';import{ServicesStep}from'./app/salon-setup/services-step';
    window.calls=[];window.continues=0;window.failName='';window.failProgress=false;window.failServices=false;window.readonly=false;
    const ready={ready:true,needsSetup:false,reasons:[],bookingStaffCount:1,eligibleBookingStaffCount:1};
    const core={salon_id:'salon-a',category:'Nails',description:'Original description',is_active:true,online_booking_enabled:true,base_price:40,duration_minutes:45,addOnServiceIds:[],bookingStaffIds:['anna'],image_enabled:false,image_path:null,price_is_starting:false,readiness:ready};
    window.catalog={canManage:true,salonId:'salon-a',canManageStaff:true,addOnLinks:[],staff:[{id:'anna',displayName:'Anna',isActive:true,onlineBookingEnabled:true,bookingReady:true},{id:'off',displayName:'Offline staff',isActive:true,onlineBookingEnabled:false,bookingReady:false}],services:[{...core,id:'mani',name:'Gel manicure',show_duration_on_booking:false,image_enabled:true,image_path:'salon-a/original.webp',price_is_starting:true,addOnServiceIds:['extra'],bookingStaffIds:['anna','off']},{...core,id:'pedi',name:'Untouched pedicure'},{...core,id:'extra',name:'Gel extra',category:'Add-ons',booking_parent_service_id:'mani'}]};
    window.team={kind:'staff-team',canManage:true,canManageStaffOnlineBooking:true,staff:[{id:'anna',staff_profile_display_name:'Anna',display_name:'Anna',job_title:'Owner',connected_user:{id:'owner'},is_active:true,online_booking_enabled:true},{id:'off',display_name:'Offline staff',job_title:'Technician',is_active:true,online_booking_enabled:false},{id:'inactive',display_name:'Inactive person',is_active:false,online_booking_enabled:false}]};
    const root=createRoot(document.getElementById('root'));
    function App({mode}){const[busy,setBusy]=useState(false),[error,setError]=useState('');const Step=mode==='staff'?StaffStep:ServicesStep;return <main className="su-wizard"><h1>{mode}</h1>{error&&<p role="alert">{error}</p>}<Step salonId="salon-a" formId="step" busy={busy} setBusy={setBusy} onSaved={async()=>{window.continues++;if(window.failProgress){window.failProgress=false;throw Error('Progress unavailable')}}} onError={setError}/><button form="step" type="submit" disabled={busy}>Save and continue</button></main>}
    let revision=0;window.show=mode=>root.render(<App key={++revision} mode={mode}/>);window.show('staff');
  `;
  const stubs = {
    "@/components/workspace-language": "export const useWorkspaceLocale=()=>window.locale||'en-US';",
    "@/app/settings/direct-settings-actions": `
      export async function loadDirectSettings(kind,salon){window.calls.push({kind:'load',name:kind,salon});if(window.failLoad){window.failLoad=false;throw Error('Load unavailable')};if(kind==='staff-team')return {...structuredClone(window.team),canManage:!window.readonly,canManageStaffOnlineBooking:!window.readonly};return{kind:'services',workspace:{...structuredClone(window.catalog),canManage:!window.readonly}};}
      export async function saveDirectStaff(salon,input){window.calls.push({kind:'staff',salon,input});if(window.failName===input.display_name){window.failName='';return{ok:false,error:'Staff save rejected'}}return{ok:true,staffId:input.creation_request_id};}
    `,
    "@/app/settings/staff-hours-booking-actions": "export async function saveStaffHoursBooking(input){window.calls.push({kind:'toggle',input});return{ok:true}}",
    "@/app/services/actions": `export async function saveServiceConfigsAction(inputs,salon){window.calls.push({kind:'services',salon,inputs});if(window.failServices){window.failServices=false;return{ok:false,message:'Service save rejected'}}return{ok:true,serviceIds:inputs.map((item,index)=>item.serviceId||'new-'+index),message:'Saved'};}`,
  };
  const bundle = await build({ stdin: { contents: source, resolveDir: process.cwd(), loader: "tsx" }, bundle: true, write: false, outdir: "fixture", jsx: "automatic", plugins: [{ name: "fixture", setup(builder) {
    builder.onResolve({ filter: /.*/ }, args => args.path in stubs ? { path: args.path, namespace: "stub" } : undefined);
    builder.onLoad({ filter: /.*/, namespace: "stub" }, args => ({ contents: stubs[args.path], loader: "jsx", resolveDir: process.cwd() }));
  } }] });
  const baseCss = `*{box-sizing:border-box}body{margin:0;font:14px Arial;color:#202723}.su-wizard{max-width:960px;padding:24px;margin:auto}.su-columns{display:grid;grid-template-columns:1.45fr 1fr;gap:32px}.su-grid{display:grid;grid-template-columns:1fr 1fr;gap:16px}.su-field{display:grid;gap:8px}.su-field input,.su-field textarea{width:100%;min-width:0;min-height:44px;font:16px Arial;padding:10px;border:1px solid #ccd7d2;border-radius:8px}.su-row{display:flex;align-items:center;gap:10px}.su-between{justify-content:space-between}.su-note{padding:20px;background:#f1f7f4;border-radius:12px}.su-box{border:1px solid #e1e8e5;border-radius:12px}.su-link{border:0;background:transparent;color:#0f766e;min-height:44px}.su-toggle,.su-check{width:22px;height:22px;flex:none}.su-muted{color:#64716b}button{min-height:44px}small{line-height:1.4}a{overflow-wrap:anywhere}@media(max-width:759px){.su-columns{grid-template-columns:1fr}.su-wizard{padding:16px}}`;
  const css = baseCss + bundle.outputFiles.find(file => file.path.endsWith(".css"))?.text;
  const browser = await chromium.launch({ executablePath: browserPath, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors = []; page.on("pageerror", error => errors.push(error.message));
    await page.route("https://setup.test/**", route => route.fulfill({ contentType: "text/html", body: `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body><div id="root"></div></body></html>` }));
    await page.goto("https://setup.test/staff");
    await page.addScriptTag({ content: bundle.outputFiles.find(file => file.path.endsWith(".js")).text });
    await page.getByRole("switch", { name: "Allow online booking for Anna" }).waitFor();
    assert.equal(await page.getByRole("switch", { name: "Allow online booking for Inactive person" }).isDisabled(), true);
    await page.getByRole("switch", { name: "Allow online booking for Offline staff" }).check();
    await page.getByRole("button", { name: "Add staff" }).click();
    await page.getByLabel("Staff display name 4").fill("Taylor");
    await page.getByRole("button", { name: "Add staff" }).click();
    await page.getByLabel("Staff display name 5").fill("Alex");
    await page.evaluate(() => window.failName = "Alex");
    await page.getByRole("button", { name: "Save and continue" }).click();
    await page.getByRole("alert").getByText("Staff save rejected").waitFor();
    assert.equal(await page.getByLabel("Staff display name 5").inputValue(), "Alex");
    await page.getByRole("button", { name: "Save and continue" }).click();
    await page.waitForFunction(() => window.continues === 1);
    const teamCalls = await page.evaluate(() => window.calls.filter(call => call.kind !== "load"));
    assert.equal(teamCalls.filter(call => call.kind === "toggle").length, 1, "successful toggle is not repeated after later failure");
    assert.deepEqual(teamCalls.find(call => call.kind === "toggle").input, { salonId: "salon-a", staffId: "off", enabled: true });
    const created = teamCalls.filter(call => call.kind === "staff");
    assert.deepEqual(created.map(call => call.input.display_name), ["Taylor", "Alex", "Alex"]);
    assert.equal(created[1].input.creation_request_id, created[2].input.creation_request_id, "failed creation retries with stable identity");
    assert(created.every(call => call.salon === "salon-a" && call.input.pos_enabled === false && call.input.salon_profile_content_posting_enabled === false));
    assert.equal(await page.locator("form").getAttribute("data-settings-dirty"), "false");
    // A same-screen remount can still match the old editor's accessible names
    // until React commits the new key. Wait for that exact node to detach.
    const editableStaff = await page.locator("form").elementHandle();
    await page.evaluate(() => { window.readonly = true; window.calls = []; window.show("staff"); });
    await editableStaff.waitForElementState("hidden");
    await page.getByRole("switch", { name: "Allow online booking for Anna" }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Add staff" }).count(), 0);
    assert.equal(await page.getByRole("switch", { name: "Allow online booking for Anna" }).isDisabled(), true);
    await page.getByRole("button", { name: "Save and continue" }).click();
    await page.waitForFunction(() => window.continues === 2);
    assert.equal(await page.evaluate(() => window.calls.filter(call => call.kind !== "load").length), 0);

    await page.evaluate(() => { window.readonly = false; window.calls = []; window.show("services"); });
    await page.getByRole("textbox", { name: "Service name" }).first().waitFor();
    assert.equal(await page.getByRole("textbox", { name: "Service name" }).count(), 2, "owned add-ons do not appear as primary services");
    const visibility=page.getByRole("switch",{ name:/Show duration to customers/ }).first();
    assert.equal(await visibility.isChecked(),false);
    await visibility.check(); await visibility.uncheck();
    await page.getByLabel("Price ($)", { exact: true }).first().fill("45.50");
    await page.getByRole("button", { name: "Add another service" }).click();
    await page.getByRole("textbox", { name: "Service name" }).nth(2).fill("New manicure");
    await page.getByLabel("Price ($)", { exact: true }).nth(2).fill("25");
    await page.getByLabel("Duration (minutes)", { exact: true }).nth(2).fill("0");
    await page.getByRole("button", { name: "Save and continue" }).click();
    assert.equal(await page.evaluate(() => window.calls.filter(call => call.kind === "services").length), 0);
    await page.getByLabel("Duration (minutes)", { exact: true }).nth(2).fill("30");
    await page.getByRole("button", { name: "Add another service" }).click();
    await page.getByRole("textbox", { name: "Service name" }).nth(3).fill("New pedicure");
    await page.getByLabel("Price ($)", { exact: true }).nth(3).fill("0");
    await page.evaluate(() => { window.failServices = true; });
    await page.getByRole("button", { name: "Save and continue" }).click();
    await page.getByRole("alert").getByText("Service save rejected").waitFor();
    assert.equal(await page.getByRole("textbox", { name: "Service name" }).nth(2).inputValue(), "New manicure");
    await page.evaluate(() => window.failProgress = true);
    await page.getByRole("button", { name: "Save and continue" }).click();
    await page.getByRole("alert").getByText(/Services saved/).waitFor();
    const serviceCalls = await page.evaluate(() => window.calls.filter(call => call.kind === "services"));
    assert.equal(serviceCalls.length, 2);
    const payload = serviceCalls[1];
    assert.equal(payload.salon, "salon-a");
    assert.deepEqual(payload.inputs.map(item => item.name), ["Gel manicure", "New manicure", "New pedicure"], "only edited/new rows are sent");
    assert.equal(payload.inputs[0].basePrice, 45.5);
    assert.equal(payload.inputs[0].showDurationOnBooking,false);
    assert.equal(payload.inputs[1].showDurationOnBooking,true);
    assert.equal(payload.inputs[0].imageEnabled, true);
    assert.equal(payload.inputs[0].imagePath, "salon-a/original.webp");
    assert.equal(payload.inputs[0].description, "Original description");
    assert.equal(payload.inputs[0].priceIsStarting, true);
    assert.deepEqual(payload.inputs[0].addOnServiceIds, ["extra"]);
    assert.deepEqual(payload.inputs[0].bookingStaffIds, ["anna", "off"], "unmodified offline assignment remains intact");
    await page.getByRole("button", { name: "Save and continue" }).click();
    await page.waitForFunction(() => window.continues === 4);
    assert.equal(await page.evaluate(() => window.calls.filter(call => call.kind === "services").length), 2, "post-save navigation retry does not create services again");

    for (const width of [320, 360, 375, 390, 414, 430, 768, 820, 1024, 1280, 1366, 1440, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `no horizontal overflow at ${width}`);
    }
    const previousCatalog = await page.locator("form").elementHandle();
    await page.evaluate(() => { window.show("services"); });
    await previousCatalog.waitForElementState("hidden");
    await page.getByRole("textbox", { name: "Service name" }).first().waitFor();
    await page.getByLabel("Price ($)", { exact: true }).first().fill("55");
    await page.evaluate(() => { window.catalog.services[0].bookingStaffIds = ["off"]; });
    const count = await page.evaluate(() => window.calls.filter(call => call.kind === "services").length);
    await page.getByRole("button", { name: "Save and continue" }).click();
    await page.getByRole("alert").getByText(/service changed/).waitFor();
    assert.equal(await page.evaluate(() => window.calls.filter(call => call.kind === "services").length), count, "concurrent edits are not overwritten");
    assert.equal(await page.getByLabel("Price ($)", { exact: true }).first().inputValue(), "55");
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

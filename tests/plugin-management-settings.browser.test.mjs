import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {build} from "esbuild";
import {chromium} from "playwright-core";

test("plugin child pages keep controls, drafts and salon targets at mobile/tablet widths",{timeout:90000},async()=>{
  const initial={installed:true,active:true,staff_enabled:false,portable_enabled:false,trial_ends_at:null,paid_until:null,has_subscription:false};
  const scopedNames=[...readFileSync("app/market/scoped-market-actions.ts","utf8").matchAll(/export async function (\w+)/g)].map(match=>match[1]);
  const stubs={
    "@/components/workspace-language":"export const WorkspaceText=({text})=>text;export const useWorkspaceTranslation=()=>s=>s;",
    "@/components/overlay-dismissal":"export const useTransientOverlay=()=>{};",
    "next/navigation":"export const useRouter=()=>({refresh(){window.refreshed=true}});",
    "next/link":"import React from 'react';export default function Link({href,children,prefetch,...props}){return <a {...props} href={href}>{children}</a>}",
    "./plugin-management-actions":`export async function setPhoneCheckinSettings(...args){window.calls.push(['phone',...args]);return {installed:args[1]}}export async function loadVietnamesePluginSettings(salon){window.calls.push(['vi-load',salon]);return {state:${JSON.stringify(initial)}}}`,
    "./plugin-settings-actions":"export async function loadBookingRulesSettingsAction(salon){return {state:{active:true,subscribed:true,published:true,content:'Original rules'}}}export async function saveBookingRulesSettingsAction(...args){window.calls.push(['rules',...args]);return {state:{active:true,subscribed:true,published:args[2],content:args[1]}}}export async function loadBookSmsSettingsAction(){return {}}export async function saveBookSmsSettingsAction(){return {}}",
    "./plugin-activation-dialog":"export const PluginActivationDialog=()=>null;",
    "./scoped-market-actions":scopedNames.map(name=>`export async function ${name}(...args){window.calls.push(['${name}',...args]);return {state:{...${JSON.stringify(initial)},staff_enabled:args[2],portable_enabled:args[3]}}}`).join("\n"),
  };
  const fixture=`import React from 'react';import{createRoot}from'react-dom/client';import{SettingsChildPages}from'./app/settings/settings-child-pages';import{PhoneCheckinSettings}from'./app/settings/phone-checkin-settings';import{VietnamesePluginSettings}from'./app/settings/vietnamese-plugin-settings';import{BookingRulesSettings}from'./app/settings/booking-plugin-settings';window.calls=[];createRoot(document.getElementById('root')).render(<SettingsChildPages><PhoneCheckinSettings salonId="salon-a" initialInstalled/><VietnamesePluginSettings salonId="salon-a"/><BookingRulesSettings salonId="salon-a"/></SettingsChildPages>);`;
  const built=await build({stdin:{contents:fixture,resolveDir:process.cwd(),loader:"tsx"},bundle:true,write:false,outdir:"fixture",jsx:"automatic",define:{"process.env":"{}"},plugins:[{name:"mock-actions",setup(b){b.onResolve({filter:/.*/},args=>args.path in stubs?{path:args.path,namespace:"stub"}:undefined);b.onLoad({filter:/.*/,namespace:"stub"},args=>({contents:stubs[args.path],loader:"jsx",resolveDir:process.cwd()}));}}]});
  const js=built.outputFiles.find(file=>file.path.endsWith(".js")).text,css=built.outputFiles.filter(file=>file.path.endsWith(".css")).map(file=>file.text).join("\n");
  const browser=await chromium.launch({headless:true,executablePath:process.env.TEST_BROWSER_PATH||"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"});
  try {for(const width of [320,390,820]){
    const page=await browser.newPage({viewport:{width,height:950}});const errors=[];page.on("pageerror",error=>errors.push(error.message));
    await page.route("https://fixture.test/**",route=>route.fulfill({contentType:"text/html",body:`<style>${css}*{box-sizing:border-box}body{margin:0;padding:12px;font:14px Arial}</style><div id="root"></div><script>${js}</script>`}));await page.goto("https://fixture.test");
    await page.getByRole("button",{name:/Check in customers by phone/}).click();
    const remove=page.getByRole("button",{name:"Remove from Reylumi",exact:true});assert.ok(await remove.isVisible());assert.ok((await remove.boundingBox()).height>=44);await remove.click();
    await page.getByRole("button",{name:"Add to Reylumi",exact:true}).waitFor();assert.deepEqual((await page.evaluate(()=>window.calls)).find(call=>call[0]==="phone"),["phone","salon-a",false]);
    assert.match(await page.getByRole("link",{name:"Manage plugin"}).getAttribute("href"),/salon=salon-a/);
    await page.locator(".settings-child-back").click();await page.getByRole("button",{name:"Tiếng Việt",exact:false}).click();
    const staff=page.getByRole("checkbox",{name:/Cho phép nhân viên/});await staff.check();await page.locator(".settings-child-back").click();await page.getByRole("button",{name:"Tiếng Việt",exact:false}).click();assert.ok(await staff.isChecked());
    await page.getByRole("button",{name:"Lưu tùy chọn",exact:true}).click();await page.waitForFunction(()=>window.calls.some(call=>call[0]==="setVietnamesePlugin"));assert.deepEqual((await page.evaluate(()=>window.calls)).find(call=>call[0]==="setVietnamesePlugin"),["setVietnamesePlugin","salon-a",true,true,false]);
    assert.match(await page.getByRole("link",{name:"Manage plugin"}).getAttribute("href"),/salon=salon-a/);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),`Vietnamese overflow at ${width}`);
    await page.locator(".settings-child-back").click();await page.getByRole("button",{name:/Edit booking rules/}).click();await page.getByRole("textbox",{name:"Booking rules",exact:true}).fill("Changed rules");
    const save=page.getByRole("button",{name:"Save",exact:true});assert.ok(await save.isVisible(),"shared Save remains visible from child editor");await save.click();await page.waitForFunction(()=>window.calls.some(call=>call[0]==="rules"));assert.deepEqual((await page.evaluate(()=>window.calls)).find(call=>call[0]==="rules"),["rules","salon-a","Changed rules",true]);assert.deepEqual(errors,[]);await page.close();
  }}finally{await browser.close();}
});

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { build } from "esbuild";

const bundle = await build({entryPoints:["lib/online-booking-window-form.ts"], platform:"node", bundle:true, write:false, format:"esm"});
const {initialBookingWindow, readBookingWindow, validOnlineBookingWindow} =
  await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].text).toString("base64"));
const legacy = {minimum_lead_time_minutes:75, maximum_advance_window_days:47};
const enabled = {...legacy, online_booking_window_enabled:true};
function form(notice, units, days) {
  const value = new FormData();
  value.set("online_booking_window_enabled","on");
  value.set("booking_notice",String(notice));
  value.set("booking_notice_unit",String(units));
  value.set("booking_window_days",String(days));
  return value;
}

test("legacy limits remain inactive, enabled odd minutes round-trip, and unrelated saves do not opt in",()=>{
  assert.deepEqual(initialBookingWindow(legacy),{enabled:false,unit:60,notice:"2",days:"60"});
  assert.deepEqual(initialBookingWindow(enabled),{enabled:true,unit:1,notice:"75",days:"47"});
  const unchanged = {minimumLeadTimeMinutes:75,maximumAdvanceWindowDays:47};
  assert.deepEqual(readBookingWindow(new FormData(),legacy),unchanged);
  assert.deepEqual(readBookingWindow(form(75,1,47),enabled),unchanged);
  assert.deepEqual(readBookingWindow(new FormData(),enabled),{...unchanged,onlineBookingWindowEnabled:false});
  assert.deepEqual(initialBookingWindow({...enabled,minimum_lead_time_minutes:1440}),{enabled:true,unit:1440,notice:"1",days:"47"});
});
test("notice uses elapsed minutes, hours or days; the maximum must leave room for a valid booking",()=>{
  for (const [n,u,days,expected] of [[0,60,1,0],[15,1,2,15],[3,60,30,180],[1,1440,30,1440],[7,1440,730,10080]]) {
    assert.deepEqual(readBookingWindow(form(n,u,days),legacy),{onlineBookingWindowEnabled:true,minimumLeadTimeMinutes:expected,maximumAdvanceWindowDays:days});
  }
  for (const input of [["",60,1],[1,1440,1],[1,1000,10],[-1,60,30],[0,1,731],[8,1440,30],[0.5,60,7],[12,60,""]]) {
    assert.throws(()=>readBookingWindow(form(...input),legacy));
  }
});

// Execute the production save action and authorization branch. Isolate the
// database and the Next cache/after callbacks, keeping the actual upsert object.
const source = ts.createSourceFile("actions.ts",readFileSync("app/bookings/actions.ts","utf8"),ts.ScriptTarget.Latest,true);
const names=["updateBookingSettingsAction","requireBookingActionContext","validateIntegerRange","failure","success"];
const body=names.map(name=>source.statements.find(s=>ts.isFunctionDeclaration(s)&&s.name?.text===name).getText(source)).join("\n");
const js=ts.transpileModule(body,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
function action({allowed=true,error=null}={}) {
  const writes=[], effects=[];
  const deps={
    exports:{}, validOnlineBookingWindow, BOOKING_PERMISSIONS:{manage:"bookings.manage"}, BOOKING_TICKET_CREATION_MODES:["manual"],
    getCurrentBusinessContext:()=>({user:{id:"user"},currentAccount:{id:"account"},currentSalon:{id:"target"}}),
    createAuthenticatedSupabaseServerClient:()=>({from(table){return {upsert(row,options){writes.push({table,row,options});return {error};}};}}),
    isSalonManageContext:()=>true, requirePermission:()=>{if(!allowed)throw Error("Denied");},isValidTimeZone:()=>true,
    revalidatePath:path=>effects.push(path),after:fn=>fn(),broadcastPosStaffChange:salon=>effects.push(salon),
  };
  const save=Function(...Object.keys(deps),js+"\nreturn exports.updateBookingSettingsAction;")(...Object.values(deps));
  return {save,writes,effects};
}
const input={confirmationMode:"request_confirmation",timezoneIana:"America/Chicago",ticketCreationMode:"manual",
  slotIntervalMinutes:15,defaultCleanupBufferMinutes:10,cancellationWindowMinutes:120,minimumLeadTimeMinutes:120,maximumAdvanceWindowDays:30};
test("only explicit limits update the current salon, opt-out and prior clients preserve numeric preferences",async()=>{
  const {save,writes,effects}=action();
  assert.equal((await save(input)).ok,true);
  assert.equal((await save({...input,onlineBookingWindowEnabled:true})).ok,true);
  assert.equal((await save({...input,onlineBookingWindowEnabled:false})).ok,true);
  for(const {row,options,table} of writes){
    assert.equal(table,"booking_settings");assert.equal(row.salon_id,"target");assert.equal(options.onConflict,"salon_id");
    assert.equal(row.default_cleanup_buffer_minutes,10);
  }
  assert(!("online_booking_window_enabled" in writes[0].row));
  for(const index of [0,2])assert(!("minimum_lead_time_minutes" in writes[index].row || "maximum_advance_window_days" in writes[index].row));
  assert.equal(writes[1].row.online_booking_window_enabled,true);
  assert.equal(writes[1].row.minimum_lead_time_minutes,120);assert.equal(writes[1].row.maximum_advance_window_days,30);
  assert.equal(writes[2].row.online_booking_window_enabled,false);assert(effects.includes("/book/target"));
});
test("denied, malformed and failed saves cannot broadcast booking changes",async()=>{
  const denied=action({allowed:false});
  assert.equal((await denied.save({...input,onlineBookingWindowEnabled:true})).code,"forbidden");assert.equal(denied.writes.length,0);
  const invalid=action();
  for(const patch of [{onlineBookingWindowEnabled:"true"},{minimumLeadTimeMinutes:1440,maximumAdvanceWindowDays:1},{maximumAdvanceWindowDays:731},{minimumLeadTimeMinutes:123.5}])
    assert.equal((await invalid.save({...input,onlineBookingWindowEnabled:true,...patch})).ok,false);
  assert.equal(invalid.writes.length,0);
  const failed=action({error:Error("Write failed")});
  assert.equal((await failed.save({...input,onlineBookingWindowEnabled:true})).ok,false);
  for(const state of [denied,invalid,failed])assert.deepEqual(state.effects,[]);
});

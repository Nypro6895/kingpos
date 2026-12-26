import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { buildSync } from "esbuild";
import ts from "typescript";

const salonId = "11111111-1111-4111-8111-111111111111";
const serviceId = "22222222-2222-4222-8222-222222222222";
const staffId = "33333333-3333-4333-8333-333333333333";
const now = "2026-10-12T20:00:00.000Z";
class BookingDate extends Date {
  constructor(...args) { super(...(args.length ? args : [now])); }
  static now() { return Date.parse(now); }
}

function compile(source, dependencies = {}) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, require: name => dependencies[name] ?? {}, Date: BookingDate, Intl, console });
  return exports;
}

// Keep real timezone conversion and slot generation; only external data is mocked.
const dates = ts.createSourceFile("bookings.ts", readFileSync("lib/bookings.ts", "utf8"), ts.ScriptTarget.Latest, true);
const dateNames = ["isIsoDate", "pad", "timeZoneParts", "timeZoneOffsetMs", "zonedDateTimeToUtcIso", "formatDateInTimeZone"];
const dateSource = dates.statements.filter(node => ts.isFunctionDeclaration(node) && dateNames.includes(node.name?.text)).map(node => node.getText(dates)).join("\n");
const dateFunctions = compile(dateSource);

const pure = { exports: {} };
new Function("module", "exports", buildSync({ stdin: { contents: 'export * from "./lib/public-booking-review";export * from "./lib/public-booking-contact";export * from "./lib/public-booking-link-selection";export * from "./lib/salon-booking-availability";', loader: "ts", resolveDir: process.cwd() }, bundle: true, platform: "node", format: "cjs", write: false }).outputFiles[0].text)(pure, pure.exports);

function fixture() {
  return {
    state: "ready",
    profile: { salon_id: salonId, name: "Test salon", public_discovery_enabled: true },
    settings: { booking_enabled: true, online_booking_visible: true, guest_booking_enabled: true,
      any_professional_enabled: false, timezone_iana: "America/Chicago", maximum_advance_window_days: 14,
      minimum_lead_time_minutes: 120, same_day_booking_enabled: false, slot_interval_minutes: 15 },
    services: [{ id: serviceId, name: "Full Set", duration_minutes: 45, base_price: 40 }],
    staff: [{ id: staffId, display_name: "Professional" }],
    assignments: [{ service_id: serviceId, staff_id: staffId, custom_duration_minutes: null, custom_price: null }],
    availability_rules: [1, 2, 3, 4, 5, 6].map(day => ({ staff_id: staffId, day_of_week: day, rule_type: "working", starts_at_local: "09:00:00", ends_at_local: "17:00:00" })),
    add_on_links: [], looks: [], busy_lines: [], time_blocks: [],
  };
}

const gelId='44444444-4444-4444-8444-444444444444',frenchId='55555555-5555-4555-8555-555555555555',massageId='66666666-6666-4666-8666-666666666666';
function extrasFixture() {
  const c=fixture();c.settings.slot_interval_minutes=5;c.settings.minimum_lead_time_minutes=0;
  for (const [id,name,group,duration,price] of [[gelId,'Gel','one',15,15],[frenchId,'French','one',10,10],[massageId,'Massage','many',10,10]]) {
    c.services.push({id,name,booking_parent_service_id:serviceId,booking_add_on_group:group,duration_minutes:duration,base_price:price});
    c.add_on_links.push({parent_service_id:serviceId,add_on_service_id:id});
    c.assignments.push({service_id:id,staff_id:staffId,custom_duration_minutes:null,custom_price:null});
  }
  return c;
}
const selection={date:'2026-10-13',serviceId,staffId,staffMode:'specific',addOnSelections:[gelId,massageId].map(serviceId=>({parentServiceId:selectionParent(),serviceId}))};
function selectionParent(){return serviceId;}
const load=(c,chosen=selection)=>loader(c).loadPublicBookingSlots({salonId,selection:chosen});
const atNine=slots=>slots.find(slot=>slot.startAt==='2026-10-13T14:00:00.000Z');

test('owned add-ons remain outside main booking menu and both groups contribute price/time',async()=>{
  const c=extrasFixture(),api=loader(c);
  const page=await api.getPublicBookingPageData(salonId,{});
  assert.equal(page.services.find(item=>item.id===gelId).isAddOnOnly,true);
  assert.equal(page.services.find(item=>item.id===gelId).addOnGroup,'one');
  const slot=atNine(await load(c));assert.ok(slot);
  assert.equal(slot.lines.length,3);
  assert.equal(slot.lines.reduce((sum,line)=>sum+line.unitPrice,0),65);
  assert.equal(slot.lines.reduce((sum,line)=>sum+line.durationMinutes,0),70);
  assert.equal(slot.endAt,'2026-10-13T15:10:00.000Z');
  assert.equal((await load(c,{...selection,serviceId:gelId,addOnSelections:[]})).length,0,'extra cannot be booked as main service');
});

test('single-choice rejects two extras while optional empty selections preserve original booking',async()=>{
  const c=extrasFixture();
  await assert.rejects(load(c,{...selection,addOnSelections:[gelId,frenchId].map(serviceId=>({parentServiceId:selectionParent(),serviceId}))}),/at most one/);
  const slot=atNine(await load(c,{...selection,addOnSelections:[]}));
  assert.equal(slot.lines.length,1);assert.equal(slot.lines[0].unitPrice,40);assert.equal(slot.endAt,'2026-10-13T14:45:00.000Z');
});

test('staff override and existing per-line buffers determine actual next bookable time',async()=>{
  const c=extrasFixture();c.settings.default_cleanup_buffer_minutes=5;
  c.assignments[0].custom_duration_minutes=50;c.assignments[0].custom_price=42;
  c.assignments.find(a=>a.service_id===gelId).custom_duration_minutes=20;
  c.assignments.find(a=>a.service_id===gelId).custom_price=18;
  const slot=atNine(await load(c));assert.ok(slot);
  assert.equal(slot.lines.reduce((sum,line)=>sum+line.unitPrice,0),70);
  assert.equal(slot.endAt,'2026-10-13T15:35:00.000Z','80 service minutes + three existing 5-minute buffers');
  c.busy_lines=slot.lines.map(line=>({booking_id:'77777777-7777-4777-8777-777777777777',staff_id:line.staffId,scheduled_start_at:line.startAt,scheduled_end_at:line.endAt}));
  const next=await load(c,{...selection,addOnSelections:[]});
  assert.equal(next[0].startAt,slot.endAt,'same staff can receive next booking at exact occupied end');
  assert.ok(!next.some(candidate=>candidate.startAt==='2026-10-13T15:30:00.000Z'),'cannot book before extra time and buffer finish');
});

test('extras invalidate slots crossing next appointment, breaks or closing time',async()=>{
  for(const kind of ['next','break','close']) {
    const c=extrasFixture();
    if(kind==='next')c.busy_lines=[{booking_id:'77777777-7777-4777-8777-777777777777',staff_id:staffId,scheduled_start_at:'2026-10-13T15:00:00Z',scheduled_end_at:'2026-10-13T15:30:00Z'}];
    if(kind==='break')c.availability_rules.push({staff_id:staffId,day_of_week:2,rule_type:'break',starts_at_local:'10:00:00',ends_at_local:'10:30:00'});
    if(kind==='close')c.availability_rules.forEach(rule=>rule.ends_at_local='10:00:00');
    assert.ok(atNine(await load(c,{...selection,addOnSelections:[]})),kind+' permits base service');
    assert.equal(atNine(await load(c)),undefined,kind+' blocks extra duration');
  }
});

test('add-ons inherit their primary staff and ignore stale independent staff choices',async()=>{
  const c=extrasFixture(),secondStaff='88888888-8888-4888-8888-888888888888';
  c.settings.split_staff_appointment_enabled=true;
  c.staff.push({id:secondStaff,display_name:'Second professional'});
  c.availability_rules.push(...c.availability_rules.map(rule=>({...rule,staff_id:secondStaff})));
  c.assignments.push({...c.assignments.find(item=>item.service_id===massageId),staff_id:secondStaff});
  const slot=atNine(await load(c,{...selection,staffMode:'split',lineStaffIds:[staffId,secondStaff,secondStaff]}));
  assert.ok(slot);assert.ok(slot.lines.every(line=>line.staffId===staffId));
  assert.equal(slot.endAt,'2026-10-13T15:10:00.000Z');
});

test('Any retries the complete group if a later extra conflicts, keeping explicit choices fixed', async () => {
  const context = extrasFixture(), second = '88888888-8888-4888-8888-888888888888';
  context.settings.any_professional_enabled = true;
  context.staff.push({id:second,display_name:'Second'});
  context.availability_rules.push(...context.availability_rules.map(rule=>({...rule,staff_id:second})));
  context.assignments.push(...context.assignments.map(a=>({...a,staff_id:second})));
  context.time_blocks.push({staff_id:staffId,starts_at:'2026-10-13T15:00:00Z',ends_at:'2026-10-13T15:10:00Z'});
  const any = {...selection,staffMode:'any',staffId:null};
  assert.equal(atNine(await load(context,selection)), undefined);
  const slot = atNine(await load(context,any));
  assert.deepEqual(Array.from(slot.lines,line=>line.staffId),[second,second,second]);
  const writes = [];
  const api = loader(context, args => writes.push(args));
  const create = choice => api.createPublicBooking({...choice,salonId,startAt:slot.startAt,idempotencyKey:'group-fixture',
    customerFirstName:'Test',customerLastName:'Guest',customerPhone:'3125550101'});
  assert.equal((await create(any)).ok,true);
  assert.equal((await create({...selection,staffMode:'split',lineStaffIds:[second,'','']})).ok,true);
  // Legacy checkout hashes freeze all of these flags. The full-schema test
  // verifies that the resolver still consumes only a main service's turn.
  assert.deepEqual(Array.from(writes[0].p_lines,line=>line.auto_assigned),[true,true,true]);
  assert.deepEqual(Array.from(writes[1].p_lines,line=>line.auto_assigned),[false,true,true]);
  const reviewed = { ...any, review: pure.exports.reviewedBooking(slot, 'America/Chicago', null), attemptProof: 'a'.repeat(64) };
  assert.equal((await create(reviewed)).ok,true);
  assert.deepEqual(Array.from(writes[2].p_lines,line=>line.auto_assigned),[true,false,false]);
  context.time_blocks = [];
  const extra = context.assignments.find(a=>a.staff_id===staffId && a.service_id===massageId);
  extra.effective_start_date = '2026-10-14';
  assert.equal(atNine(await load(context,any)).lines[0].staffId,second);
  extra.effective_start_date = '2026-10-13';
  extra.effective_end_date = '2026-10-13';
  assert.equal(atNine(await load(context,any)).lines[0].staffId,staffId);
});

function opportunityFixture() {
  const c = fixture();
  c.settings.any_professional_enabled = true;
  c.settings.split_staff_appointment_enabled = true;
  const a = staffId, b = gelId, d = frenchId;
  const shifts = c.availability_rules.slice();
  for (const id of [b,d]) {
    c.staff.push({id, display_name: id === b ? "B" : "C"});
    c.assignments.push({...c.assignments[0], staff_id:id});
    c.availability_rules.push(...shifts.map(rule => ({...rule, staff_id:id})));
  }
  c.staff_cycle = {last_staff_id:b, version:"10", balances:{[a]:1/6,[b]:1/6,[d]:-1/3}};
  const request = {date:selection.date, serviceIds:[serviceId], staffMode:'any'};
  return {c,a,b,d,request};
}

test('preview uses opportunity balances before the old cursor, never exposes or consumes them',async()=>{
  const {c,a,b,d,request}=opportunityFixture();
  const before=JSON.stringify(c.staff_cycle), api=loader(c);
  for(const date of [request.date,'2026-10-14',request.date]) {
    const slots=await api.loadPublicBookingSlots({salonId,selection:{...request,date}});
    assert.ok(slots.length>1);
    assert.ok(slots.every(slot=>slot.lines[0].staffId===a),'the old cursor alone would have selected C');
  }
  assert.equal(atNine(await load(c,{...request,staffMode:'specific',staffId:d})).lines[0].staffId,d);
  const page=await api.getPublicBookingPageData(salonId,{serviceId});
  assert.doesNotMatch(JSON.stringify(page),/staffCycle|balances|opportunities/);
  assert.equal(JSON.stringify(c.staff_cycle),before);
  c.staff_cycle.balances={[a]:0,[b]:0,[d]:0};
  assert.equal(atNine(await load(c,request)).lines[0].staffId,d,'ties follow the last shared choice');
});

test('multiple automatic groups use virtual credit; an explicit group does not change the order',async()=>{
  const {c,a,b,d,request}=opportunityFixture();
  c.services.push({...c.services[0],id:massageId,name:'Second service'});
  c.assignments.push(...c.assignments.map(row=>({...row,service_id:massageId})));
  const group={...request,serviceIds:[serviceId,massageId]};
  const getStaff=async selection=>Array.from(atNine(await load(c,selection)).lines,line=>line.staffId);
  assert.deepEqual(await getStaff(group),[a,b]);
  assert.deepEqual(await getStaff({...group,staffMode:'split',lineStaffIds:[d,null]}),[d,a]);
  assert.deepEqual(await getStaff({...group,staffMode:'split',lineStaffIds:[a,null]}),[a,a]);
  c.assignments[0].custom_duration_minutes=60;
  c.time_blocks=[{staff_id:b,starts_at:'2026-10-13T15:30:00Z',ends_at:'2026-10-13T16:00:00Z'}];
  assert.deepEqual(await getStaff({...group,staffMode:'split',lineStaffIds:[null,b]}),[b,b],
    'A is free but their longer service would put the explicit second service into a break');
});

function loader(context, onCreate) {
  return compile(readFileSync("lib/public-booking.ts", "utf8"), {
    "@/lib/market-payments": { marketServiceClient: () => ({ rpc: async (name) => {
      assert.equal(name, "get_booking_opportunity_context");
      return { data: context, error: null };
    } }) },
    "@/lib/read-context-scope": { getReadAbortSignal: () => undefined },
    "@/lib/bookings": dateFunctions,
    "@/lib/public-booking-contact": pure.exports,
    "@/lib/public-booking-review": pure.exports,
    "@/lib/public-booking-attempt": { bookingAttemptKey: () => "review-v1-group-fixture" },
    "@/lib/public-booking-link-selection": pure.exports,
    "@/lib/salon-booking-availability": pure.exports,
    "@/lib/salon-operating-status": { getPublicSalonOperatingHours: async () => ({ timeZone: "America/Chicago", weeklyHours: [1,2,3,4,5,6].map(dayOfWeek=>({dayOfWeek,opensAtLocal:"09:00",closesAtLocal:"17:00"})), specialHours: [], override: null, status: { kind: "open" } }) },
    "@/lib/supabase/server": {
      createSupabaseServerClient: () => ({ rpc: async (name,args) => {
        if (name === "create_public_booking") {
          onCreate(args);
          return { data: { ok: true, booking_id: salonId, manage_token: "a".repeat(64) }, error: null };
        }
        return { data: name === "get_public_booking_context" ? context : null, error: null };
      } }),
      createAuthenticatedSupabaseServerClient: async () => null,
    },
    "@/lib/content-booking": { loadPublicContentBookingOptions: async () => [] },
    "@/lib/booking-deposit": { publicBookingDeposit: async () => null, prepareBookingDeposit: async () => null },
    "@/lib/salon-profile": { getSalonProfileMediaUrl: () => null },
    "@/lib/staff-profile": { getStaffProfileAvatarUrl: () => null },
  });
}




test('shared category extras stay outside the main menu and retain scheduling rules',async()=>{
 const c=extrasFixture();for(const service of c.services.slice(1)){service.booking_parent_service_id=null;service.category='Add-ons';}
 const api=loader(c);const page=await api.getPublicBookingPageData(salonId,{});
 assert.equal(page.services.filter(service=>!service.isAddOnOnly).length,1);
 const slot=atNine(await load(c));assert.ok(slot);assert.equal(slot.lines.reduce((sum,line)=>sum+line.unitPrice,0),65);
 await assert.rejects(load(c,{...selection,addOnSelections:[gelId,frenchId].map(serviceId=>({parentServiceId:selectionParent(),serviceId}))}),/at most one/);
});

test('a normal service can be booked independently or reused as another service add-on',async()=>{
 const c=fixture();c.settings.slot_interval_minutes=5;c.settings.minimum_lead_time_minutes=0;
 c.services.push({id:gelId,name:'Eyebrow wax',category:'Waxing',duration_minutes:10,base_price:10});c.add_on_links.push({parent_service_id:serviceId,add_on_service_id:gelId});c.assignments.push({service_id:gelId,staff_id:staffId,custom_duration_minutes:null,custom_price:null});
 const page=await loader(c).getPublicBookingPageData(salonId,{});assert.equal(page.services.find(service=>service.id===gelId).isAddOnOnly,false,'ordinary service stays in main menu');
 const extra=atNine(await load(c,{...selection,addOnSelections:[{parentServiceId:serviceId,serviceId:gelId}]}));assert.equal(extra.lines.length,2);assert.equal(extra.lines.reduce((sum,line)=>sum+line.unitPrice,0),50);
 const independent=atNine(await load(c,{...selection,serviceId:gelId,addOnSelections:[]}));assert.equal(independent.lines.length,1);assert.equal(independent.lines[0].unitPrice,10);
});


test('two primary services keep separate staff while each add-on follows its own parent',async()=>{
  const c=extrasFixture(),secondStaff='88888888-8888-4888-8888-888888888888';
  c.settings.split_staff_appointment_enabled=true;
  c.staff.push({id:secondStaff,display_name:'Second professional'});
  c.availability_rules.push(...c.availability_rules.map(rule=>({...rule,staff_id:secondStaff})));
  c.services.push({id:frenchId.replace('55555555','99999999'),name:'Wax',duration_minutes:10,base_price:10});
  const secondService=c.services.at(-1).id;
  c.assignments.push({service_id:secondService,staff_id:secondStaff,custom_duration_minutes:null,custom_price:null});
  c.assignments.push({...c.assignments.find(item=>item.service_id===massageId),staff_id:secondStaff});
  c.add_on_links.push({parent_service_id:secondService,add_on_service_id:massageId});
  const slot=atNine(await load(c,{...selection,serviceIds:[serviceId,secondService],staffMode:'split',lineStaffIds:[staffId,secondStaff,secondStaff,staffId],addOnSelections:[{parentServiceId:serviceId,serviceId:gelId},{parentServiceId:secondService,serviceId:massageId}]}));
  assert.ok(slot);
  assert.deepEqual(Array.from(slot.lines,line=>line.staffId),[staffId,staffId,secondStaff,secondStaff]);
});


test('any available chooses a primary professional qualified for all selected add-ons',async()=>{
  const c=extrasFixture(),secondStaff='88888888-8888-4888-8888-888888888888';
  c.settings.any_professional_enabled=true;
  c.staff.push({id:secondStaff,display_name:'Second professional'});
  c.availability_rules.push(...c.availability_rules.map(rule=>({...rule,staff_id:secondStaff})));
  c.assignments.push({...c.assignments.find(item=>item.service_id===serviceId),staff_id:secondStaff});
  c.assignments.filter(item=>item.service_id!==serviceId).forEach(item=>{item.staff_id=secondStaff;});
  const slot=atNine(await load(c,{...selection,staffMode:'any',staffId:null}));
  assert.ok(slot);assert.ok(slot.lines.every(line=>line.staffId===secondStaff));
});

// Only isolated, in-memory fixtures. Browser requests never leave Playwright.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import postcss from "postcss";
import tailwindcss from "@tailwindcss/postcss";
import { build } from "esbuild";
import { chromium, webkit } from "playwright-core";

const out = path.resolve(process.env.ADMIN_QA_OUT || "artifacts/admin-listing-review");
const root = process.cwd();
const read = file => fs.readFileSync(file, "utf8");
const portrait = [[320,568],[360,800],[375,812],[390,844],[414,896],[430,932],[768,1024],[820,1180],[1024,1366]];
const sizes = [...portrait, ...portrait.map(([w, h]) => [h, w]), [1280,720], [1366,768], [1440,900], [1920,1080], [900,650]];
const id = n => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const stamp = "2026-12-20T11:30:00.000Z";
const salon = {
  id: id(10), name: "Linden Nail Studio", address: "170 Lake St, Madison, WI 53703", status: "active",
  ownership: "unclaimed", is_public: true, discovery_enabled: true, admin_hidden: false,
  can_hide: true, can_restore: false, version: stamp,
};
const thread = {
  kind: "thread", id: id(1), reference: "#00000000", title: "Review this closed salon",
  status: "new", created_at: stamp, updated_at: stamp, category: null, reason: null,
  customer_email: "operator@qa.invalid", customer_name: "Alex Lee", needs_delivery_review: false,
  message: "The location at 170 Lake St has closed. Can you remove the listing from Explore? https://reylumi.com/explore/salons/" + salon.id,
};
const report = (n, status = "new") => ({
  kind: "report", id: id(n), reference: "RPT-" + String(n).padStart(6,"0"),
  title: "Salon report: " + salon.name, status, created_at: stamp, updated_at: stamp,
  category: "salon_report", reason: "closed",
});
const primary = report(21);
const context = {
  salon, link_kind: "url", link_version: "0", can_link: true, source_item: thread,
  items: [thread, primary, report(22, "under_review"), report(23, "resolved")],
  page: 1, page_size: 20, total: 4,
  history: [{ id:id(50), action: "restore", actor_name: "Jordan Lee", reason: "Reopened after verification.", created_at: stamp }],
};
const reportData = {
  detail: {
    report: { ...primary, report_number: primary.reference, summary: primary.title, source: "guest_salon_report",
      priority: "normal", description: "Salon is closed or does not exist", subject_location_id: salon.id },
    subject: { type: "location", id: salon.id, label: salon.name }, notes: [], timeline: [],
  },
  preview: { context_path: "/explore/salons/" + salon.id }, errors: [],
};
const locationData = {
  location: { ...salon, address_line1:"170 Lake St", city:"Madison", state:"WI", country:"US", postal_code:"53703", created_at:stamp, updated_at:stamp },
  related_reports: [reportData.detail.report],
};

const business={...locationData.location,owners:[],verification:"none",marked:false,ownership:"unclaimed"};
const directory={
  items:[business],total:1,page:1,cities:["Madison"],counts:{all:1,active:1,unclaimed:1},
  reviews:[],review_total:0,missing_contacts:[],missing_contact_total:0,followups:[],followup_due_total:0,
};

const unsupported = "async () => { throw new Error('Unexpected non-listing action'); }";
const mocks = {
  "../post-safety/case-card":"export const PostSafetyCaseCard=()=>null;",
  "../claims/review-controls":"export const ClaimAttachment=()=>null;",
  "../verification/attachment-button":"export const VerificationAttachmentButton=()=>null;",
  "../inbox/actions":"export const updateSupportThreadAction="+unsupported+";export const resolveSupportDeliveryAction="+unsupported,
  dashboardActions:["dashboardCancelDeletionAction","dashboardLocationNoteAction","dashboardRecoveryAction","reviewDashboardRequestAction"].map(name=>"export const "+name+"="+unsupported+";").join(""),
  "server-only": "export {};",
  "next/link": "export default function Link({children,href,prefetch,scroll,...props}){return <a {...props} href={href}>{children}</a>}",
  "next/navigation": "export const useRouter=()=>({refresh(){window.refreshes++},push(url){location.assign(url)}}), usePathname=()=>location.pathname,useSearchParams=()=>new URLSearchParams(location.search),notFound=()=>{throw Error('Not found')};",
  "next/image": "export default function Image({unoptimized,priority,fill,...props}){return <img {...props}/>}",
  "@/components/feedback-link": "export {default} from 'next/link';",
  "@/components/experience-page": "export const withExperiencePage=page=>page;",
  "@/components/feedback-search-form": "export const FeedbackSearchForm=()=>null, SearchSubmitButton=()=>null;",
  "@/components/compact-filters": "export const CompactFilters=()=>null;",
  "@/components/submit-button": "export const SubmitButton=({children})=><button>{children}</button>;",
  "@/components/salon-member-badge": "export const SalonName=({name})=><span>{name}</span>;",
  "@/app/account/logout-button": "export const LogoutButton=({children,className})=><button className={className}>{children}</button>;",
  "./admin-support-hub": "export const AdminSupportHub=()=>null;",
  "./campaign-review-alerts": "export const CampaignReviewAlerts=()=>null;",
  "./social-content-decision": "export const SocialContentDecision=()=>null;",
  "@/lib/admin-support-client": "export const openAdminSupport=()=>{};",
  "@/lib/platform-admin/auth": "export const requirePlatformAdmin=async()=>window.actor;",
  "@/lib/platform-admin/report-context": "export const loadAdminReportContext=async()=>window.fixture.reportData;",
  "@/lib/platform-admin/inbox": "export const getSupportThread=async()=>({thread:window.fixture.thread,messages:[]});",
  "@/lib/platform-admin/locations": "export const getPlatformAdminLocationDetail=async()=>window.fixture.locationData;",
  "@/lib/platform-admin/notes": "export const listPlatformAdminNotes=async()=>({items:[]});",
  "@/lib/platform-admin/rpc": "export const callPlatformAdminRpc=async()=>[];",
  "@/lib/platform-admin/attention": "export const getAdminAttentionState=async()=>false;",
  "@/lib/support-email": "export const getSupportEmailConfig=async()=>({from:'support@qa.invalid'}),publicSupportEmailConfig=x=>x,supportEmailReady=()=>true;",
  "@/app/support/actions": "export const reopenContentReportReview="+unsupported,
  "../dashboard/actions": "export const dashboardCaseAction="+unsupported,
  "../dashboard/account-actions":"export const dashboardAccountAction="+unsupported+";export const saveDashboardFollowupAction="+unsupported,
  "./workspace-actions":["takeBusinessReviewAction","bulkBusinessFollowupAction","businessStatusAction"].map(name=>"export const "+name+"="+unsupported+";").join(""),
  "@/components/workspace-language":"export const WorkspaceText=({text})=>text, useWorkspaceTranslation=()=>s=>s;",
  "./account-actions": "export const dashboardAccountAction="+unsupported,
  "@/app/(app)/admin/actions": ["createAdminNoteAction","updateAdminLocationProfileAction","updateAdminLocationStatusAction"].map(name=>"export const "+name+"="+unsupported+";").join(""),
  inboxActions: ["addSupportNoteAction","sendSupportReplyAction","updateSupportThreadAction","resolveSupportDeliveryAction"].map(name=>"export const "+name+"="+unsupported+";").join(""),
  reviewActions: "export const updateListingLink=args=>window.perform('link',args),updateListingVisibility=args=>window.perform('visibility',args);",
  "./resolve-actions": "export const resolveListingAction=args=>window.perform('resolve',args);",
};

const entry = `
  import { createRoot } from "react-dom/client";
  import { ListingReviewProvider } from "./app/(app)/admin/listing-review/listing-review";
  import { AdminShell } from "./app/(app)/admin/_components/admin-ui";
  import Inbox from "./app/(app)/admin/inbox/[threadId]/page";
  import Location from "./app/(app)/admin/locations/[locationId]/page";
  import { BusinessesWorkspace } from "./app/(app)/admin/locations/businesses-workspace";
  import { DashboardDetailPanel } from "./app/(app)/admin/dashboard/dashboard-detail";
  import Report from "./app/(app)/admin/reports/[reportId]/page";
  import { PLATFORM_ADMIN_PERMISSIONS as P } from "./types/platform-admin";
  const { thread, reportData, locationData } = window.fixture;
  const permissions = location.search.includes("denied") ? [P.access,P.inboxRead,P.reportsRead] : location.search.includes("readonly")
    ? [P.access,P.locationsRead,P.reportsRead,P.inboxRead] : Object.values(P);
  const actor = window.actor = { userId:"${id(499)}",roleSlug:"platform_owner",roleName:"Platform Owner",permissions };
  window.refreshes = 0;
  async function render() {
    const searchParams = Promise.resolve({});
    const dashboard = new URLSearchParams(location.search).get("queue");
    const detail = dashboard==="cases" ? { ...reportData,kind:"cases",permissions,assignees:[],membershipId:actor.userId,roleSlug:actor.roleSlug }
      : { kind:"inbox",detail:{thread,messages:[]},permissions,emailReady:true,emailFrom:"support@qa.invalid" };
    const body = location.pathname==="/admin/locations" ? <BusinessesWorkspace data={window.fixture.directory} permissions={permissions} actorId={actor.userId}/>
      : dashboard ? <div className="admin-dashboard admin-home"><section className="dashboard-queue-section">
        <div className="dashboard-table-scroll"><table className="dashboard-queue-table"><tbody><tr className="dashboard-expanded-row">
          <td colSpan={7}><div className="dashboard-expanded-content"><DashboardDetailPanel data={detail} item={{href:"/admin"}}
            viewerId={actor.userId} onComplete={()=>{}}/></div></td>
        </tr></tbody></table></div>
      </section></div>
      : location.pathname.includes("/inbox/") ? await Inbox({params:Promise.resolve({threadId:thread.id}),searchParams})
      : location.pathname.includes("/locations/") ? await Location({params:Promise.resolve({locationId:locationData.location.id}),searchParams})
      : await Report({params:Promise.resolve({reportId:reportData.detail.report.id}),searchParams});
    createRoot(document.getElementById("root")).render(<AdminShell context={actor}><ListingReviewProvider>{body}</ListingReviewProvider></AdminShell>);
  }
  render();
`;
const bundle = await build({
  stdin: { contents: entry, loader: "tsx", resolveDir: root },
  bundle:true, write:false, outdir:out, platform:"browser", jsx:"automatic",
  define:{ "process.env.NODE_ENV": '"production"' },
  plugins:[{
    name:"isolated-admin",
    setup(api) {
      api.onResolve({ filter:/.*/ }, args => {
        const key = (args.path === "./actions" || args.path === "../actions")
          ? (args.importer.includes("listing-review") ? "reviewActions" : args.importer.includes("dashboard-detail") ? "dashboardActions" : args.importer.includes("businesses-workspace") ? "@/app/(app)/admin/actions" : "inboxActions")
          : args.path;
        return Object.hasOwn(mocks, key) ? { path:key, namespace:"mock" } : undefined;
      });
      api.onLoad({ filter:/.*/, namespace:"mock" }, args => ({ contents:mocks[args.path], loader:"tsx", resolveDir:root }));
    },
  }],
});
const globalCSS = await postcss([tailwindcss()]).process(read("app/globals.css"), {from:"app/globals.css"});
const css = [globalCSS.css,read("components/settings-style.css"),read("app/(app)/admin/admin.css"),
  read("app/(app)/admin/admin-workspace.css"), ...bundle.outputFiles.filter(f=>f.path.endsWith(".css")).map(f=>f.text)].join("\n");
const js = bundle.outputFiles.find(f=>f.path.endsWith(".js")).text;
const html = `<!doctype html><html lang="en" class="h-full bg-white antialiased"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/qa.css">
</head><body class="min-h-full bg-white text-zinc-950"><div id="root"></div><script src="/qa.js"></script></body></html>`;

const routes = { thread:"/admin/inbox/"+thread.id, report:"/admin/reports/"+primary.id, location:"/admin/locations/"+salon.id, dashboardThread:"/admin?queue=inbox", dashboardReport:"/admin?queue=cases" };
async function run(engine) {
  const dir = path.join(out,engine.name());
  fs.mkdirSync(dir,{recursive:true});
  const browser = await engine.launch({headless:true});
  const page = await browser.newPage({timezoneId:"America/Chicago",locale:"en-US",serviceWorkers:"block"});
  page.setDefaultTimeout(5000);
  const errors = [], rows = [], calls = [], external = [], dialogs = [];
  page.on("pageerror",e=>errors.push(String(e)));
  page.on("console",msg=>{ if (msg.type() === "error" && !msg.text().includes("Failed to load resource")) errors.push(msg.text()); });
  page.on("dialog",async dialog=>{dialogs.push(dialog.message());await dialog.accept();});
  await page.addInitScript(fixture=>{window.fixture=fixture;}, {thread,reportData,locationData,directory});
  let fixture, scenario, failRead, failWrite, releaseRead, slowRead;
  const reads=[];
  await page.exposeFunction("perform", async (action,input)=>{
    calls.push({action,input});
    if (failWrite) { failWrite=false; return {ok:false,message:"The record changed. Refresh and try again."}; }
    if (action==="visibility") {
      const visible = input.action==="restore";
      if (fixture.salon.id!==input.salonId || !input.verified || input.version!==fixture.salon.version || !input.reason?.trim()) throw new Error("Invalid visibility request");
      Object.assign(fixture.salon,{is_public:visible,discovery_enabled:visible,can_restore:!visible,can_hide:visible,admin_hidden:!visible,version:"v"+calls.length});
      fixture.history.unshift({id:id(60+calls.length),action:visible?"restore":"hide",actor_name:"QA User",reason:input.reason,created_at:stamp});
      return {ok:true,message:visible?"Listing restored.":"Listing hidden."};
    }
    if(action==="link") {
      fixture.salon=input.salonId ? structuredClone(salon) : null;
      fixture.link_kind=input.salonId ? "explicit" : "unlinked";
      fixture.link_version=String(calls.length);
      return {ok:true,message:"Business linked."};
    }
    if(action==="resolve" && input.thread && !input.resume) return {ok:false,recovery:"finish",message:"Email accepted. Finish the resolution."};
    if(action==="resolve") return {ok:true,message:"Selected cases resolved."};
    throw new Error("Unknown action "+action);
  });
  await page.route("**/*",async route=>{
    const request=route.request(), url=new URL(request.url());
    if (url.origin !== "http://127.0.0.1") { external.push(url.origin); return route.abort(); }
    const reply = (contentType,body)=>route.fulfill({contentType,body});
    if (url.pathname==="/qa.js") return reply("text/javascript",js);
    if (url.pathname==="/qa.css") return reply("text/css",css);
    if (url.pathname==="/brand/reylumi-logo-horizontal.png") return route.fulfill({path:"public"+url.pathname});
    if (url.pathname==="/admin/locations/workspace") return route.fulfill({json:{
      kind:"location",business,id:salon.id,name:salon.name,status:salon.status,createdAt:stamp,href:routes.location,
      followup:null,assignees:[],activity:[],notes:[],errors:[],
    }});
    if (url.pathname==="/admin/lookup") return route.fulfill({json:{items:[{id:salon.id,label:salon.name}]}});
    if (url.pathname==="/admin/listing-review/context") {
      reads.push(Object.fromEntries(url.searchParams));
      if (scenario==="slow") await slowRead;
      if (failRead) { failRead=false; return route.fulfill({status:503,json:{error:"Listing review unavailable."}}); }
      const source=url.searchParams.get("source");
      if (url.searchParams.get("page")==="2" && scenario==="many") return route.fulfill({json:{...fixture,page:2,items:[report(98)]}});
      if (source==="location" && scenario==="unlinked") return route.fulfill({json:{...context,source_item:null,link_kind:"direct"}});
      return route.fulfill({json:fixture});
    }
    if (request.resourceType()==="document") return reply("text/html",html);
    return route.fulfill({status:204});
  });
  async function screenshot(name) {
    const y=await page.evaluate(()=>{const current=scrollY;document.activeElement?.blur();window.scrollTo({top:0,behavior:"instant"});return current;});
    await page.waitForFunction(()=>scrollY===0);
    await page.screenshot({path:path.join(dir,name+".png"),fullPage:true});
    await page.evaluate(top=>window.scrollTo({top,behavior:"instant"}),y);
  }
  async function go(source="thread",state="default") {
    scenario=state;
    fixture=structuredClone(context);
    if(state==="slow") slowRead=new Promise(done=>{releaseRead=done;});
    if(source!=="thread" && source!=="dashboardThread") Object.assign(fixture,{source_item:source==="location"?null:primary,link_kind:"direct",can_link:false});
    if(state==="long") {
      fixture.salon.name="Linden"+"A".repeat(115);
      fixture.salon.address="Suite"+"B".repeat(150);
      fixture.items[1].title="Salon report: "+"J".repeat(140);
      fixture.history[0].reason="X".repeat(240);
    }
    if(state==="unlinked") Object.assign(fixture,{salon:null,link_kind:"ambiguous",items:[],total:0,history:[]});
    if(state==="blocked") {
      fixture.items[0].needs_delivery_review=true;
      fixture.source_item=fixture.items[0];
    }
    if(state==="longEmail") fixture.items[0].customer_email="a.very.long.business.operator.email.address.for.qa@your-domain-name.invalid";
    if(state==="private") Object.assign(fixture.salon,{is_public:false,discovery_enabled:false,can_hide:false,can_restore:false});
    if(state==="many") Object.assign(fixture,{items:Array.from({length:20},(_,i)=>report(21+i)),total:21});
    if(state==="empty") Object.assign(fixture,{items:[],total:0,history:[]});
    if(state==="readonly") {
      fixture.can_link=false; fixture.salon.can_hide=false; fixture.salon.can_restore=false;
    }
    failRead=state==="error";
    await page.goto("http://127.0.0.1"+routes[source]+(routes[source].includes("?")?"&":"?")+"qa="+state);
    await page.locator("main").waitFor();
    await page.evaluate(()=>document.fonts.ready);
  }

  const review = page.locator("[data-listing-review]");
  const button = name => review.getByRole("button",{name,exact:typeof name==="string"});
  const checkLayout = async state => {
    const result=await review.evaluate(root=>{
      const { width, height } = window.visualViewport;
      const visible=el=>el.getClientRects().length>0 && getComputedStyle(el).visibility!=="hidden"
        && (!el.closest("details:not([open])") || el.matches("details,summary") || el.closest("summary"));
      const issues=[];
      const elements=[root,...root.querySelectorAll("*")].filter(visible);
      const controls=[];
      if(document.documentElement.scrollWidth>width+1) issues.push("page exceeds viewport");
      for (const el of elements) {
        const box=el.getBoundingClientRect(), style=getComputedStyle(el);
        const label=(el.getAttribute("aria-label")||el.innerText||el.tagName).trim().slice(0,50);
        if (box.left< -1 || box.right>width+1) issues.push("outside viewport: "+label);
        if (el.clientWidth>0 && el.scrollWidth>el.clientWidth+2 && style.overflowX==="visible"
          && !el.matches("input,textarea,select")) issues.push("content wider than element: "+label);
        if(el.matches("select") && style.whiteSpace!=="nowrap" && style.whiteSpace!=="pre") issues.push("native select can clip wrapped text: "+style.whiteSpace);
        if(!el.matches("summary,a[href],button,select,textarea,input:not([type=hidden])")) continue;
        const target=el.matches("input[type=checkbox],input[type=radio]") ? el.closest("label")||el : el;
        const rect=target.getBoundingClientRect();
        if (rect.width<43.5 || rect.height<43.5) issues.push("small target "+Math.round(rect.width)+"×"+Math.round(rect.height)+": "+label);
        if (!el.labels?.length && !el.getAttribute("aria-label") && !el.getAttribute("aria-labelledby") && !el.innerText?.trim()) issues.push("missing name: "+el.outerHTML.slice(0,180));
        for (const other of controls) {
          if (other.target.contains(target)||target.contains(other.target)) continue;
          if(Math.min(other.rect.right,rect.right)-Math.max(other.rect.left,rect.left)>1 &&
            Math.min(other.rect.bottom,rect.bottom)-Math.max(other.rect.top,rect.top)>1)
            issues.push("overlap: "+label+" / "+other.label);
        }
        controls.push({label,target,rect});
      }
      return {width,height,controls:controls.length,issues:[...new Set(issues)]};
    });
    rows.push({state,...result});
    if(result.issues.length) console.warn(state,result.width,result.height,result.issues.slice(0,4));
  };
  const waitReady = () => button("Hide from Explore").waitFor();
  async function matrix() {
    for(const source of Object.keys(routes)) {
      await go(source);
      await waitReady();
      const expected=source==="dashboardThread" ? "thread" : source==="dashboardReport" ? "report" : source;
      assert.equal(reads.at(-1).source,expected);
      assert.equal(reads.at(-1).id,routes[expected].split("/").at(-1));
      if(expected!=="location") assert.equal(await review.getByRole("link",{name:"View business"}).getAttribute("href"),routes.location);
      assert.equal(await review.getByRole("link",{name:/public page/i}).getAttribute("href"),"/explore/salons/"+salon.id);
      for (const [width,height] of sizes) {
        await page.setViewportSize({width,height});
        await checkLayout(source);
        if ([320,390,768,1366].includes(width)) await screenshot(source+"-"+width+"x"+height);
      }
    }
  }
  const reason = review.getByRole("textbox",{name:/internal reason/i});
  async function keyboard(input) {
    const size=page.viewportSize();
    if(size.width>820)return;
    await input.focus();
    await page.setViewportSize({width:size.width, height:Math.max(275,size.height-290)});
    await page.waitForFunction(()=>{
      const rect=document.activeElement.getBoundingClientRect();
      const bar=document.querySelector(".admin-topbar").getBoundingClientRect();
      return document.activeElement.matches("[data-support-input]") && rect.top>=bar.bottom-1 && rect.bottom<=innerHeight+1;
    });
    await checkLayout("short-viewport");
    await page.setViewportSize(size);
  }
  async function decisions() {
    const initial=calls.length;
    await go(); await waitReady();
    await button("Hide from Explore").click();
    const hide=button("Confirm hide");
    await hide.waitFor();
    await hide.click();
    assert.equal(calls.length,initial);
    await reason.fill("Address and closure verified.");
    await hide.click();
    assert.equal(calls.length,initial);
    await review.getByRole("checkbox").check();
    assert(await hide.isEnabled());
    await keyboard(reason);
    await checkLayout("hide");
    await screenshot("hide-"+page.viewportSize().width);
    failWrite=true;
    await hide.click();
    await review.getByText(/record changed/i).waitFor();
    assert.equal(await reason.inputValue(),"Address and closure verified.");
    await hide.click();
    await button("Restore listing").waitFor();
    assert.equal(calls[initial+1].input.action,"hide");
    assert.equal(calls[initial+1].input.sourceId,thread.id);
    assert.equal(calls[initial+1].input.salonId,salon.id);
    await button("Restore listing").click();
    await reason.fill("New evidence verified.");
    await review.getByRole("checkbox").check();
    await checkLayout("restore");
    await button("Confirm restore").click();
    await waitReady();
    assert.equal(calls[initial+2].input.action,"restore");
    assert.equal(calls.length,initial+3);
  }
  async function linkBusiness() {
    await go("thread","unlinked");
    await button("Link business").click();
    const picker=review.getByRole("combobox");
    await picker.fill("Linden");
    await review.getByRole("option").waitFor();
    await checkLayout("picker");
    await picker.press("ArrowDown");
    await picker.press("Enter");
    await review.getByText(salon.address,{exact:false}).waitFor();
    await reason.fill("Verified with existing listing.");
    await checkLayout("link");
    await button("Save link").click();
    await waitReady();
    assert.equal(calls.at(-1).input.salonId,salon.id);
    assert.equal(calls.at(-1).input.threadId,thread.id);
    await button("Unlink").click();
    await reason.fill("Incorrect business selected.");
    await button("Confirm unlink").click();
    await button("Link business").waitFor();
    assert.equal(calls.at(-1).input.salonId,null);
  }
  async function resolve() {
    await go(); await waitReady();
    const initial=calls.length;
    await button(/resolve & reply/i).click();
    const reportBox=review.getByRole("checkbox",{name:/RPT-000021/});
    assert.equal(await reportBox.isChecked(),false);
    assert.equal(await review.getByRole("checkbox",{name:/RPT-000023/}).count(),0);
    await reportBox.check();
    await review.getByLabel("Email reply",{exact:true}).fill("Thank you for contacting us. We reviewed the listing.");
    await keyboard(review.getByRole("textbox",{name:/email reply/i}));
    await review.getByLabel("Report resolution",{exact:true}).fill("This request has been reviewed.");
    await reason.fill("Checked the address and status.");
    await checkLayout("compose");
    await screenshot("compose-"+page.viewportSize().width);
    await button("Preview").click();
    await checkLayout("preview");
    assert.equal(calls.length,initial);
    await button("Edit").click();
    assert.equal(await reason.inputValue(),"Checked the address and status.");
    await button("Preview").click();
    await button("Send reply & resolve").click();
    await button("Finish without resending").waitFor();
    assert.equal(await button("Send reply & resolve").count(),0);
    await checkLayout("recovery");
    await button("Finish without resending").click();
    await review.getByText(/selected cases resolved/i).waitFor();
    assert.equal(calls.length,initial+2);
    assert.equal(calls.at(-2).input.requestId,calls.at(-1).input.requestId);
    assert.equal(calls.at(-1).input.resume,true);
    await waitReady();
    const sent=calls.at(-1).input;
    assert.equal(sent.thread.id,thread.id);
    assert.equal(sent.thread.customer_email,thread.customer_email);
    assert.deepEqual(sent.reports.map(row=>row.id),[primary.id]);
    assert.equal(sent.confirm,true);
    assert(!sent.body.includes(sent.reason));
  }
  async function reportsOnly() {
    await go("dashboardReport","longEmail"); await waitReady();
    await button(/resolve & reply/i).click();
    const choose=review.getByRole("combobox",{name:/inbox recipient/i});
    assert.equal(await choose.inputValue(),"");
    await choose.selectOption(thread.id);
    await review.getByText(/^Only a\.very\.long\.business/).waitFor();
    await checkLayout("long-recipient");
    if(page.viewportSize().width===320) await screenshot("long-recipient-320");
    await choose.selectOption("none");
    await review.getByRole("checkbox",{name:/RPT-000021/}).check();
    await review.getByRole("checkbox",{name:/RPT-000022/}).check();
    await review.getByLabel("Report resolution",{exact:true}).fill("Report reviewed.");
    await reason.fill("Both reports verified.");
    await checkLayout("reports-only");
    if(page.viewportSize().width===320) await screenshot("no-email-320");
    await button("Preview").click();
    await button("Resolve reports").click();
    await review.getByText(/selected cases resolved/i).waitFor();
    await waitReady();
    const sent=calls.at(-1).input;
    assert.equal(sent.thread,null);
    assert.equal(sent.body,"");
    assert.deepEqual(sent.reports.map(row=>row.id),[primary.id,id(22)]);
    await go("thread","blocked"); await waitReady();
    assert.equal(await button(/resolve & reply/i).count(),0);
    await button("Resolve reports").click();
    assert.equal(await review.getByRole("combobox",{name:/inbox recipient/i}).count(),0);
  }
  async function businessDrawer() {
    scenario="default";
    fixture={...structuredClone(context),link_kind:"direct",can_link:false,source_item:null};
    await page.goto("http://127.0.0.1/admin/locations");
    await page.getByLabel("Details of "+salon.name,{exact:true}).click();
    const link=page.getByRole("link",{name:/listing & reports/i});
    await link.waitFor();
    assert.equal(await link.getAttribute("href"),routes.location+"#listing-review");
    const rect=await link.boundingBox();
    const {width,height}=page.viewportSize();
    assert(rect && rect.width>=44 && rect.height>=44 && rect.x>=0 && rect.x+rect.width<=width+1, JSON.stringify({width,height,rect}));
    rows.push({state:"business-drawer",width,height,controls:1,issues:[]});
    await page.screenshot({path:path.join(dir,"drawer-"+width+".png")});
    await link.click();
    await page.locator("#listing-review [data-listing-review]").waitFor();
    await waitReady();
    assert.equal(new URL(page.url()).hash,"#listing-review");
  }
  async function edgeCases() {
    const prior=reads.length;
    await go("thread","denied");
    assert.equal(await review.count(),0);
    assert.equal(reads.length,prior);
    await go("thread","slow");
    await review.getByText(/checking for related requests/i).waitFor();
    await checkLayout("loading");
    assert(releaseRead);
    releaseRead();
    await waitReady();
    await go("thread","readonly");
    await review.getByText(salon.name,{exact:false}).first().waitFor();
    assert.equal((await review.getByRole("button",{name:/hide from explore|change link|resolve & reply/i}).count()),0);
    await checkLayout("readonly");
    await go("thread","private");
    await review.getByText("Not public",{exact:true}).waitFor();
    assert.equal(await button(/restore listing|hide from explore/i).count(),0);
    await go("thread","error");
    await button(/retry|try again/i).waitFor();
    await checkLayout("error");
    await button(/retry|try again/i).click();
    await waitReady();
    await go("location","empty"); await waitReady();
    await checkLayout("empty");
    await go("thread","long"); await waitReady();
    await review.locator("summary").filter({hasText:"Activity history"}).click();
    await checkLayout("long");
    await screenshot("long-"+page.viewportSize().width);
    await go("report","many"); await waitReady();
    await button(/show all/i).click();
    await review.getByText("RPT-000040").waitFor();
    await checkLayout("many");
    await button("Next").click();
    await review.getByText("RPT-000098").waitFor();
    await button("Previous").click();
    await review.getByText("RPT-000021").waitFor();
  }
  try {
    await matrix();
    for(const [width,height] of [[320,568],[820,1180],[1366,768]]) {
      await page.setViewportSize({width,height});
      await decisions();
      await linkBusiness();
      await resolve();
      await edgeCases();
      await reportsOnly();
      await businessDrawer();
    }
    assert.deepEqual(external,[]);
    assert.deepEqual(errors,[]);
    assert.equal(rows.filter(r=>r.issues.length).length,0,"Layout issues found; see "+dir);
    console.log(engine.name(), browser.version(), "PASS",rows.length,"layout checks",calls.length,"isolated actions");
  } catch(error) {
    await screenshot("failure");
    console.error(page.url(),await review.allTextContents(),errors);
    throw error;
  } finally {
    fs.writeFileSync(path.join(dir,"results.json"),JSON.stringify({engine:engine.name(),version:browser.version(),rows,errors,external,calls,dialogs},null,2));
    await browser.close();
  }
}
const engines=[chromium,webkit].filter(engine=>!process.env.QA_ENGINE || process.env.QA_ENGINE===engine.name());
assert(engines.length,"Expected QA_ENGINE=chromium or QA_ENGINE=webkit");
for(const engine of engines) await run(engine);

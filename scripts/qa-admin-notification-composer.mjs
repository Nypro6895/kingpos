// Offline only. Bundle the actual admin page, composer and form, replacing all data and mutation boundaries.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { build } from "esbuild";
import postcss from "postcss";
import tailwind from "@tailwindcss/postcss";
import { chromium } from "playwright-core";

const root = process.cwd();
const out = process.env.ADMIN_QA_OUT ?? path.join(root, "artifacts", "admin-notifications");
fs.mkdirSync(out, { recursive: true });
const alice = { id: "11111111-0000-4000-a000-000000000001", label: "Alex Chen · alex.a@example.test" };
const bob = { id: "22222222-0000-4000-b000-000000000002", label: "Alex Chen · alex.b@example.test" };
const stubs = {
  "next/link": `export const useLinkStatus=()=>({pending:false});export default function Link({href,children,...props}){return <a href={href} {...props}>{children}</a>}`,
  "next/form": `export default function Form({action,children,...props}){return <form action={action} method="get" {...props}>{children}</form>}`,
  "next/navigation": `export const usePathname=()=>location.pathname;export const useRouter=()=>({refresh(){}});export const useSearchParams=()=>new URLSearchParams(location.search);`,
  "@/app/account/logout-button": "export const LogoutButton=()=>null;",
  "@/components/submit-button": "export const SubmitButton=()=>null;",
  "@/components/experience-page": "export const withExperiencePage=page=>page;",
  "@/lib/platform-admin/auth": `export async function requirePlatformAdmin(key){if(!window.perms.includes(key))throw Error("Forbidden");return {permissions:window.perms}}`,
  "@/lib/platform-admin/permissions": `export {PLATFORM_ADMIN_PERMISSIONS} from "./types/platform-admin";`,
  "@/lib/platform-admin/workflows": `export async function listAdminNotifications(){return {items:[{id:"notice",recipient_name:"Alex Chen",recipient_user_id:"${alice.id}",delivery_status:"suppressed",title:"History",body:"x".repeat(220),created_at:"2026-12-10T10:00:00Z",reason:"Audit"}],page:1,page_size:25,total:1}}`,
  "./admin-topbar": "export const AdminTopbar=()=>null;",
  "./admin-navigation": "export const AdminNavigation=()=>null;",
  "../workflow-actions": `export async function sendAdminNotificationAction(form){
    window.calls.push(Object.fromEntries(form));
    if(window.fail==="network")throw Error("Offline");
    if(window.fail)return {ok:false,message:"Please retry."};
    return {ok:true,message:"Saved in fixture."};
  }`,
};
const entry = `import {createRoot} from "react-dom/client";
import Notifications from "./app/(app)/admin/notifications/page";
import {NotificationComposer} from "./app/(app)/admin/_components/notification-composer";
import {EntityPicker} from "./app/(app)/admin/_components/entity-picker";
import {PLATFORM_ADMIN_PERMISSIONS as P} from "./types/platform-admin";
const root=createRoot(document.getElementById("root"));
window.calls=[];window.lookups=[];window.fail=false;
const alice=${JSON.stringify(alice)},bob=${JSON.stringify(bob)};
window.fetch=async url=>{
  if (!url.startsWith("/admin/lookup?"))throw Error("Unexpected request");
  const q=new URL(url,location.href).searchParams.get("q");
  window.lookups.push(q);
  return {ok:q!=="broken",json:async()=>{
    if(q==="slow")await new Promise(resolve=>window.releaseSlow=resolve);
    return {items:q==="empty"?[]:q==="bob"?[bob]:[alice]};
  }};
};
window.show=async(mode="full",userId)=>{
  window.perms=[P.notificationsRead,...(mode==="restricted"?[]:[P.usersRead]),...(mode==="readonly"?[]:[P.notificationsSend])];
  const view=mode==="fixed"?<NotificationComposer userId={userId} recipientName={userId===alice.id?"Alice A":"Bob B"} onSent={()=>window.sent=true}/>:
    mode==="other"?<form><EntityPicker kind="location" name="businessId" label="Business" defaultLabel="Selected business" defaultValue={alice.id}/></form>:
    await Notifications({searchParams:Promise.resolve({userId})});
  root.render(<div className="admin-workspace"><div className="admin-stage"><main className="admin-content" data-mode={mode}>{view}</main></div></div>);
};
window.show();`;
const bundle = await build({
  stdin: { contents: entry, resolveDir: root, loader: "tsx" }, platform: "browser", bundle: true, write: false,
  outdir: out, jsx: "automatic", define: { "process.env.NODE_ENV": '"production"' },
  plugins: [{ name: "offline", setup(api) {
    api.onResolve({filter: /.*/}, args => Object.hasOwn(stubs, args.path) ? { path: args.path, namespace: "stub" } : undefined);
    api.onLoad({filter: /.*/, namespace: "stub"}, args => ({contents: stubs[args.path], loader: "tsx", resolveDir: root}));
  }}],
});
const js = bundle.outputFiles.find(file => file.path.endsWith(".js")).text;
const { css: utilities } = await postcss([tailwind()]).process(
  '@import "tailwindcss" source(none); @source "./app/(app)/admin"; @source "./components";',
  { from: path.join(root, "qa.css") },
);
assert(utilities.includes(".min-h-11"));
const css = [utilities, ...bundle.outputFiles.filter(f => f.path.endsWith(".css")).map(f => f.text),
  ...["admin.css", "admin-workspace.css"].map(name => fs.readFileSync("app/(app)/admin/" + name, "utf8")),
  ".admin-workspace{--font-app-sans:Arial,sans-serif}"].join("\n");

const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage({ hasTouch: true, viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(5000);
  const dialogs = [], errors = [], sizes = [];
  let confirm = true;
  page.on("dialog", async dialog => { dialogs.push(dialog.message()); if (confirm) await dialog.accept(); else await dialog.dismiss(); });
  page.on("pageerror", error => { errors.push(error.message); console.error(error); });
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  await page.route("**/*", route => {
    if (route.request().url() !== "http://127.0.0.1/admin/notifications") return route.abort();
    return route.fulfill({ contentType:"text/html", body: `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body><div id="root"></div><script>${js.replaceAll("</script>", "<\\/script>")}</script></body></html>` });
  });
  await page.goto("http://127.0.0.1/admin/notifications");
  const summary = page.getByText("Compose a message", { exact:true });
  await summary.click();
  const form = page.locator('form:has(input[name="title"])');
  const lookup = form.getByRole("combobox");
  const title = form.locator('[name="title"]');
  const body = form.locator('[name="body"]');
  const reason = form.locator('[name="reason"]');
  const recipient = form.locator('[name="user_id"]');
  const preview = form.getByRole("button", { name:"Preview", exact:true });
  const panel = form.locator('[aria-label="Notification preview"]');
  const send = form.getByRole("button", { name:"Send notification" });
  const calls = () => page.evaluate(() => window.calls);
  const show = async (mode, id) => {
    await page.evaluate(([m, user]) => window.show(m, user), [mode, id]);
    await page.locator(`main[data-mode="${mode}"]`).waitFor();
  };
  async function draft() {
    await title.fill("Your support request");
    await body.fill("Hello,\nWe have an update.");
    await reason.fill("Private support note");
  }
  async function invalid() {
    await panel.waitFor({ state: "hidden" });
    assert(await send.isDisabled());
  }
  await draft();
  assert(await preview.isDisabled());
  await lookup.fill("slow");
  await page.waitForFunction(() => Boolean(window.releaseSlow));
  await lookup.fill("bob");
  await form.getByRole("option", {name:bob.label}).waitFor();
  await page.evaluate(() => window.releaseSlow());
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.deepEqual(await form.getByRole("option").allTextContents(), [bob.label]);
  await lookup.fill("broken");
  await form.getByRole("alert").waitFor();
  await lookup.fill("empty");
  await form.getByText("No matching records.").waitFor();
  await lookup.fill("alice");
  await form.getByRole("option", {name:alice.label}).click();
  assert.equal(await recipient.inputValue(), alice.id);
  await title.press("Enter");
  await form.evaluate(node => node.requestSubmit());
  await invalid();
  assert.equal((await calls()).length, 0);
  assert.equal(dialogs.length, 0);
  await preview.click();
  assert((await panel.innerText()).includes(alice.label));
  assert(!(await panel.innerText()).includes("Private support note"));
  await form.evaluate(node => node.requestSubmit());
  await title.press("Enter");
  await lookup.press("Enter");
  assert.equal(dialogs.length, 0);
  await title.fill("Updated request");
  await invalid();
  await preview.click();
  await body.fill("Updated message");
  await invalid();
  await preview.click();
  await lookup.fill("bob");
  await invalid();
  assert.equal(await recipient.inputValue(), "");
  await form.getByRole("option", {name:bob.label}).waitFor();
  await lookup.press("ArrowDown");
  await lookup.press("Enter");
  assert.equal(await recipient.inputValue(), bob.id);
  await invalid();
  await preview.click();
  await form.getByRole("button", {name:"Clear"}).click();
  await invalid();
  assert.equal(await lookup.inputValue(), "");
  await lookup.fill("bob");
  await form.getByRole("option", {name:bob.label}).click();
  await draft();
  await preview.click();
  assert((await panel.innerText()).includes(bob.label));
  assert(!(await panel.innerText()).includes(alice.label));
  const portrait = [[320,568],[360,800],[375,812],[390,844],[414,896],[430,932],[768,1024],[820,1180],[1024,1366]];
  for (const [width,height] of [...portrait,...portrait.map(([w,h])=>[h,w]),[1280,720],[1366,768],[1440,900],[1920,1080]]) {
    await page.setViewportSize({width,height});
    await send.scrollIntoViewIfNeeded();
    const metrics = await form.evaluate(node => {
      const rects = [...node.querySelectorAll('button,input:not([type=hidden]),textarea')].map(c=>c.getBoundingClientRect());
      const button = node.querySelector('button[type=submit]'), r = button.getBoundingClientRect();
      return {
        overflow: Math.max(document.documentElement.scrollWidth - innerWidth, node.scrollWidth - node.clientWidth),
        small: rects.filter(r => r.width < 43.9 || r.height < 43.9).length,
        out: rects.filter(r => r.left < 0 || r.right > innerWidth + 1).length,
        blocked: !button.contains(document.elementFromPoint(r.x+r.width/2, r.y+r.height/2)),
      };
    });
    sizes.push({width,height,...metrics});
    assert.deepEqual(metrics,{overflow:0,small:0,out:0,blocked:false},JSON.stringify(sizes.at(-1)));
    if ([320,390,768,1440].includes(width)) await page.screenshot({path:path.join(out,`notification-${width}.png`),fullPage:true});
  }
  confirm = false;
  await send.click();
  assert(dialogs.at(-1).includes(bob.label));
  assert.equal((await calls()).length, 0);
  confirm = true;
  await recipient.evaluate((node, id) => { node.value = id; }, alice.id);
  await send.click();
  await invalid();
  assert.equal((await calls()).length, 0);
  await preview.click();
  await page.evaluate(() => window.fail="network");
  await send.click();
  await form.getByText(/could not be completed/).waitFor();
  assert.equal(await recipient.inputValue(), bob.id);
  assert.equal(await reason.inputValue(), "Private support note");
  assert.equal(await body.inputValue(), "Hello,\nWe have an update.");
  await page.evaluate(() => window.fail=true);
  await send.click();
  await form.getByText("Please retry.").waitFor();
  const first = (await calls())[0];
  assert.equal(first.user_id,bob.id);
  assert(first.request_id);
  assert.equal((await calls())[1].request_id,first.request_id);
  await title.fill("Another notice");
  await preview.click();
  await send.click();
  await form.getByText("Please retry.").waitFor();
  assert.notEqual((await calls())[2].request_id,first.request_id);
  await title.fill("Your support request");
  await preview.click();
  await page.evaluate(() => window.fail=false);
  await send.click();
  await form.getByText("Saved in fixture.").waitFor();
  assert.equal((await calls())[3].request_id, first.request_id);
  for (const field of [lookup,recipient,title,body,reason]) assert.equal(await field.inputValue(),"");
  await invalid();
  await show("fixed",alice.id);
  await draft();
  await preview.click();
  assert.match(await panel.innerText(),/Alice A · 11111111/);
  await show("fixed",bob.id);
  await page.waitForFunction(id=>document.querySelector('[name="user_id"]').value===id,bob.id);
  await invalid();
  assert.equal(await title.inputValue(),"");
  await draft();
  await preview.click();
  assert.match(await panel.innerText(),/Bob B · 22222222/);
  await send.click();
  await page.waitForFunction(()=>window.sent);
  assert.equal((await calls()).at(-1).user_id,bob.id);
  assert.notEqual((await calls()).at(-1).request_id,first.request_id);
  assert.equal(await recipient.inputValue(),bob.id);
  await show("restricted",alice.id);
  assert.equal(await summary.count(),0);
  assert.equal(await page.locator('a[href^="/admin/users/"], [role="combobox"]').count(),0);
  await show("readonly",alice.id);
  assert.equal(await summary.count(),0);
  assert.equal(await page.locator('a[href^="/admin/users/"]').count(),1);
  await show("other");
  assert.equal(await page.locator('[name="businessId"]').inputValue(),alice.id);
  await page.getByRole("button",{name:"Clear"}).click();
  await page.getByRole("combobox").fill("bob");
  await page.getByRole("option").click();
  assert.equal(await page.locator('[name="businessId"]').inputValue(),bob.id);
  assert.deepEqual(errors,[]);
  const report = {screens:sizes,offlineActionCalls:(await calls()).length,errors};
  fs.writeFileSync(path.join(out,"results.json"),JSON.stringify(report,null,2));
  console.log(`PASS: ${sizes.length} viewports, recipient preview, stale lookup, Enter, retries, reset, fixed account, permissions, shared picker. No external requests.`);
} finally {
  await browser.close();
}

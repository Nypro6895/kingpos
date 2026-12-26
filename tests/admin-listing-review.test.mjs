import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

function load(file, deps = {}) {
  const { outputText } = ts.transpileModule(readFileSync(file, "utf8"), {
    fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const result = {};
  new Function("exports", "require", outputText)(result, key => {
    assert.ok(Object.hasOwn(deps, key), "Unexpected dependency " + key);
    return deps[key];
  });
  return result;
}

const base = "app/(app)/admin/listing-review/";
const types = load("types/platform-admin.ts");
const P = types.PLATFORM_ADMIN_PERMISSIONS;
const validate = load("lib/platform-admin/validation.ts", { "@/types/platform-admin": types, "server-only": {} });
const model = load(base + "model.ts", { "@/types/platform-admin": types });
const salonId = "d7400000-7413-5df0-a041-7d0000000010";
const sourceId = "d7400000-7413-4df0-a041-7d0000000020";
function harness(permissions = Object.values(P), response = { ok: true }) {
  const calls = [], paths = [];
  const actor = permissions ? { permissions } : null;
  const mock = {
    "@/lib/platform-admin/validation": validate,
    "@/types/platform-admin": types,
    "@/lib/platform-admin/auth": {
      requirePlatformAdmin: async permission => {
        if (!permissions?.includes(permission)) throw Error("Denied");
        return actor;
      },
      getCurrentPlatformAdminContext: async () => actor,
    },
    "@/lib/platform-admin/rpc": { callPlatformAdminRpc: async (name, args) => {
      calls.push({ name, args });
      if (response instanceof Error) throw response;
      return response;
    } },
    "next/cache": { revalidatePath: path => paths.push(path) },
    "next/server": { NextResponse: Response },
    "./model": model, "../model": model,
  };
  const { GET } = load(base + "context/route.ts", mock);
  return { ...load(base + "actions.ts", mock), paths, calls,
    read: (source = "thread", id = sourceId, page = "1") => GET({ nextUrl: { searchParams: new URLSearchParams({ source, id, page }) } }) };
}

test("listing data is private and checks the source-specific read permission on every request", async () => {
  for (const permissions of [null, [], [P.access,P.inboxRead], [P.access,P.locationsRead], [P.locationsRead,P.inboxRead]]) {
    const api = harness(permissions);
    const result = await api.read();
    assert.equal(result.status, 403);
    assert.equal(result.headers.get("cache-control"), "private, no-store");
    assert.equal(api.calls.length, 0);
  }
  const api = harness([P.access,P.reportsRead,P.locationsRead], { items: [], history: [] });
  assert.equal((await api.read("report",sourceId,"2")).status, 200);
  assert.deepEqual(api.calls, [{ name: "get_admin_listing_review", args: { p_source: "report", p_source_id: sourceId, p_page: 2 } }]);
  for (const args of [["bogus"], ["report","not-an-id"], ["report",sourceId,"0"], ["report",sourceId,"1.5"]]) {
    assert.equal((await api.read(...args)).status, 400);
  }
  assert.equal(api.calls.length, 1);
  const failed = await harness(undefined, new Error("private backend details")).read();
  assert.equal(failed.status, 503);
  assert.doesNotMatch(await failed.text(), /private backend/);
});

const change = { source: "thread", sourceId, salonId, reason: "  Verified the business  ", version: "current", action: "hide", verified: true };
test("visibility validates the exact target, reason and confirmation before RPC and revalidates the public page", async () => {
  const api = harness();
  for (const override of [{verified:false}, {verified:"true"}, {source:"bad"}, {action:"delete"}, {reason:"  "}, {reason:"x".repeat(1001)}, {version:""}, {sourceId:"bad"}, {salonId:"bad"}]) {
    assert.equal((await api.updateListingVisibility({ ...change, ...override })).ok, false);
  }
  assert.equal(api.calls.length, 0);
  assert.deepEqual(api.paths, []);
  assert.equal((await api.updateListingVisibility(change)).ok, true);
  assert.deepEqual(api.calls, [{ name: "set_admin_listing_visibility", args: { p_source:"thread", p_source_id:sourceId,
    p_salon_id:salonId, p_action:"hide", p_reason:"Verified the business", p_expected_version:"current" } }]);
  assert.ok(api.paths.includes("/explore/salons/" + salonId));
  assert.ok(api.paths.includes("/explore"));
  const stale = harness(undefined, new Error("This listing changed."));
  assert.equal((await stale.updateListingVisibility({...change,action:"restore"})).ok,false);
  assert.deepEqual(stale.paths,[]);
  const denied = harness([P.access,P.locationsRead,P.locationsUpdateStatus]);
  assert.equal((await denied.updateListingVisibility(change)).ok,false);
  assert.equal(denied.calls.length,0);
});

test("link changes require management, preserve the reviewed version and allow an explicit unlink only", async () => {
  const api = harness();
  const link = { version:"link-1", threadId:sourceId, salonId, reason:"Reviewed request" };
  assert.equal((await api.updateListingLink({...link,salonId:undefined})).ok,false);
  assert.equal((await api.updateListingLink(link)).ok,true);
  assert.equal((await api.updateListingLink({...link,salonId:null})).ok,true);
  assert.deepEqual(api.calls.map(row=>[row.name,row.args.p_expected_version,row.args.p_salon_id]),
    [["set_admin_listing_link","link-1",salonId],["set_admin_listing_link","link-1",null]]);
  await assert.rejects(harness([P.access,P.locationsRead,P.inboxRead]).updateListingLink(link),/Denied/);
  assert.equal((await harness([P.access,P.inboxManage,P.inboxRead]).updateListingLink(link)).ok,false);
});

test("selection is page-scoped, deduplicates the source and never infers a recipient from free text", () => {
  const thread = { kind:"thread", id:sourceId, customer_email:"inbox@example.invalid", status:"new", updated_at:"version" };
  const row = { kind:"report", category:"salon_report", id:"report-1", title:"Mail other@example.invalid", reference:"Test" };
  const data = {source_item:row, items:[thread,{...row,category:"other",id:"other"},{...thread,id:"no-contact",customer_email:null}]};
  for (const list of [data, {...data,items:[...data.items,row]}]) {
    const options = model.resolutionOptions(list,[P.inboxRead,P.reportsRead]);
    assert.deepEqual(options.reports.map(r=>r.id),["report-1"]);
    assert.deepEqual(options.threads.map(t=>t.customer_email),["inbox@example.invalid"]);
    assert.deepEqual(model.resolutionOptions(list,[]),{reports:[],threads:[]});
  }
});

test("no restore for an inactive, private or solely owner-unpublished listing", () => {
  const permissions=[P.locationsUpdateStatus];
  const held={status:"active",is_public:false,discovery_enabled:false,admin_hidden:true,can_restore:true};
  assert.equal(model.listingAction(held,permissions),"restore");
  for(const override of [{admin_hidden:false},{status:"inactive"},{discovery_enabled:true},{can_restore:false}]) {
    assert.equal(model.listingAction({...held,...override},permissions),null);
  }
  assert.equal(model.listingAction(held,[]),null);
});

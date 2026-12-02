import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

async function actions({denied = false, failure = false} = {}) {
  const calls = [];
  globalThis.__pluginManagementTest = {
    async scope(salonId, action) {
      calls.push(["scope", salonId]);
      if (denied || !salonId) throw new Error("Owner access required.");
      return action();
    },
    async set(installed) { calls.push(["set", installed]); return failure ? {error:"Save failed."} : {installed}; },
    async state(salonId) { calls.push(["state", salonId]); return {installed:true, active:true}; },
    revalidate(path) { calls.push(["revalidate", path]); },
  };
  const output = await build({
    entryPoints:["app/settings/plugin-management-actions.ts"], bundle:true, write:false, format:"esm", platform:"node",
    plugins:[{name:"isolated-domain", setup(builder) {
      builder.onResolve({filter:/^(next\/cache|@\/)/}, args => ({path:args.path, namespace:"domain"}));
      builder.onLoad({filter:/.*/,namespace:"domain"}, args => ({contents:
        args.path === "next/cache" ? "export const revalidatePath=(...a)=>globalThis.__pluginManagementTest.revalidate(...a)" :
        args.path.endsWith("market-target-context") ? "export const withMarketTarget=(...a)=>globalThis.__pluginManagementTest.scope(...a)" :
        args.path.endsWith("service-relay/actions") ? "export const setServiceRelayPlugin=(...a)=>globalThis.__pluginManagementTest.set(...a)" :
        "export const vietnamesePluginState=(...a)=>globalThis.__pluginManagementTest.state(...a)"
      }));
    }}],
  });
  return {calls, api:await import(`data:text/javascript;base64,${Buffer.from(output.outputFiles[0].text+`\n// ${Math.random()}`).toString("base64")}`)};
}

test("Phone removal uses the selected salon scope and existing domain action", async()=>{
  const {calls,api}=await actions();
  assert.deepEqual(await api.setPhoneCheckinSettings("selected-salon",false),{installed:false});
  assert.deepEqual(calls,[["scope","selected-salon"],["set",false],["revalidate","/settings"]]);
});
test("Unauthorized salon never reaches mutation or state reads",async()=>{
  const {calls,api}=await actions({denied:true});
  assert.match((await api.setPhoneCheckinSettings("another-salon",false)).error,/Owner access/);
  assert.match((await api.loadVietnamesePluginSettings("another-salon")).error,/Owner access/);
  assert.deepEqual(calls,[["scope","another-salon"],["scope","another-salon"]]);
});
test("Malformed toggles are rejected and domain failures do not report a saved setting",async()=>{
  const {calls,api}=await actions({failure:true});
  assert.match((await api.setPhoneCheckinSettings("selected-salon","false")).error,/Invalid/);
  assert.deepEqual(calls,[]);
  assert.deepEqual(await api.setPhoneCheckinSettings("selected-salon",true),{error:"Save failed."});
  assert.deepEqual(calls,[["scope","selected-salon"],["set",true]]);
});
test("Vietnamese plugin state reads the explicit salon after ownership authorization",async()=>{
  const {calls,api}=await actions();
  assert.deepEqual(await api.loadVietnamesePluginSettings("selected-salon"),{state:{installed:true,active:true}});
  assert.deepEqual(calls,[["scope","selected-salon"],["state","selected-salon"]]);
});

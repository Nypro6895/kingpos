import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import ts from "typescript";
import * as crypto from "node:crypto";

function load(path, modules = {}, env = {}) {
  const exports = {};
  const { outputText } = ts.transpileModule(readFileSync(path,"utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  new Function("require","exports","process",outputText)(key => modules[key] ?? {}, exports, {
    env: { SUPABASE_SERVICE_ROLE_KEY: crypto.randomBytes(32).toString("hex"), ...env },
  });
  return exports;
}
const normalize = load("lib/phone-normalization.ts");
const phone = "+12025550123";
test("account phone input preserves the shared search key and rejects ambiguous or malformed destinations",()=>{
  for (const v of ["2025550123","(202) 555-0123","+1 202-555-0123","12025550123"]) {
    assert.equal(normalize.normalizeAccountPhone(v),phone);
  }
  assert.equal(normalize.normalizeAccountPhone("+44 20 7946 0958"),"+442079460958");
  for (const v of ["","123456789","++12025550123","+02025550123","1234567890123456","2025550123 ext 123","202-555-0123x"]) {
    assert.equal(normalize.normalizeAccountPhone(v),null);
  }
});

test("successful phone verification keeps the original login and releases only a new OTP session",async()=>{
  const events=[];
  const {verifyPhoneVerificationOtp}=load("lib/phone-otp.ts",{
    "@/lib/phone-normalization":normalize,
    "@/lib/supabase/session-policy":{tokenSessionId:value=>value},
    "@/lib/supabase/server":{getSupabaseConfig:()=>({}),getAccessTokenFromRequest:async()=>"original",setSupabaseSessionCookies:()=>events.push("cookie")},
  });
  for(const key of ["temporary","original"]){
    let done=false;
    const auth={
      getUser:async()=>({data:{user:done?{id:"one",phone,phone_confirmed_at:"confirmed"}:{id:"one"}}}),
      verifyOtp:async()=>{done=true;return {data:{user:{id:"one"},session:{user:{id:"one"},access_token:key}}};},
      signOut:async({scope})=>events.push([key,scope]),
    };
    const result=await verifyPhoneVerificationOtp({phone,code:"123456",supabase:{auth}});
    assert.equal(result.ok,true);
  }
  assert.deepEqual(events,[["temporary","local"]]);
});

function actors(env = { REYLUMI_AUTH_PHONE_UNLINK_ENABLED: "1" }) {
  const actor={id:"public-a",auth_user_id:"holder",email:"untrusted@example.invalid"};
  const auth={id:"holder",email:"holder@example.invalid",email_confirmed_at:"2026-12-01"};
  const state={sid:"session-one",sent:[],calls:[],sms:[],enabled:true};
  const logic=load("lib/account-phone-change.ts",{
    "node:crypto":crypto, "@/lib/phone-normalization":normalize,
    "@/lib/abuse-server":{assertAbuseRequest:async()=>{},abuseServiceClient:()=>({rpc:async(name,params)=>{
      assert.equal(name,"phone_access_step");
      state.calls.push(params);
      return {data:state.denied?{error:"review"}:{ok:true}};
    }})},
    "@/lib/email":{isEmailProviderConfigured:async()=>state.enabled,sendEmail:async input=>{
      state.sent.push(input);return {status:"sent"};
    }},
    "@/lib/system-sms":{systemSmsReady:async()=>state.enabled,sendSystemSms:async(...args)=>{state.sms.push(args);return "local";}},
    "@/lib/supabase/server":{getSupabaseAuthUser:async()=>auth,
      getAccessTokenFromRequest:async()=>"local."+Buffer.from(JSON.stringify({sub:auth.id,session_id:state.sid})).toString("base64url")+".fixture"},
  },env);
  return {state,auth,actor,run:input=>logic.handlePhoneSecurity(actor,input),remove:()=>logic.removeAccountPhone(actor)};
}
test("unavailable Auth unlink cannot create a hold, send a code or arm a removal",async()=>{
  const {state,auth,run,remove}=actors({});
  Object.assign(auth,{phone,phone_confirmed_at:"2026-12-01"});
  for(const input of [{phone,purpose:"request"},{phone,purpose:"release",requestId:"one"},{phone:""},
    {phone,purpose:"request",challenge:"old",code:"123456"}]) {
    assert.match((await run(input)).error,/contact support/);
  }
  assert.match(await remove(),/contact support/);
  assert.deepEqual([state.calls,state.sent,state.sms],[[],[],[]]);
  assert.equal((await run({phone:"+12025550124"})).sent,true);
  assert.equal((await run({phone,purpose:"cancel",requestId:"one"})).sent,true);
});
test("proof has a distinct purpose, operation, session and actor, with no code in replies or persisted parameters",async()=>{
  const {state,run,auth}=actors();
  const sent=await run({phone});
  assert.equal(sent.sent,true);
  assert.equal(state.sent[0].to,auth.email);
  const code=state.sent[0].text.match(/code (\d{6})/)[1];
  assert.deepEqual(Object.keys(sent).sort(),["challenge","error","sent"]);
  assert.match(state.calls[0].p_digest,/^[a-f0-9]{64}$/);
  assert.ok(!Object.values(state.calls[0]).includes(code));
  await run({phone,code,challenge:sent.challenge});
  assert.equal(state.calls.at(-1).p_digest,state.calls[0].p_digest);
  await run({phone,code,challenge:sent.challenge,purpose:"request"});
  assert.notEqual(state.calls.at(-1).p_digest,state.calls[0].p_digest);
  state.sid="session-two";
  await run({phone,code,challenge:sent.challenge});
  assert.notEqual(state.calls.at(-1).p_digest,state.calls[0].p_digest);
  auth.id="another";
  await assert.rejects(()=>run({phone}));
  assert.equal(state.sent.length,1);
});
test("review, provider outage and invalid purpose never send a claim code",async()=>{
  const {state,run}=actors();
  state.denied=true;
  assert.ok((await run({phone,purpose:"request"})).error);
  state.denied=false;state.enabled=false;
  assert.ok((await run({phone,purpose:"request"})).error);
  assert.ok((await run({phone,purpose:"release"})).error);
  assert.ok((await run({phone,purpose:"bind"})).error);
  assert.deepEqual(state.sms,[]);
  state.enabled=true;
  assert.equal((await run({phone,purpose:"request"})).sent,true);
  assert.equal(state.sms.length,1);
  assert.equal(state.sms[0][1],phone);
  assert.equal(state.sent.length,0);
});
test("mismatched provider actor cannot replace browser cookies after SMS verification",async()=>{
  let writes=0;
  const {verifyPhoneVerificationOtp}=load('lib/phone-otp.ts',{
    "@/lib/phone-normalization":normalize,
    "@/lib/supabase/server":{getSupabaseConfig:()=>({}),setSupabaseSessionCookies:()=>{writes++;}},
  });
  const auth={getUser:async()=>({data:{user:{id:'one'}}}),verifyOtp:async()=>({data:{user:{id:'one'},session:{user:{id:'two'}}}})};
  const result=await verifyPhoneVerificationOtp({phone,code:'123456',supabase:{auth}});
  assert.equal(result.code,'auth_user_changed');
  assert.equal(writes,0);
});

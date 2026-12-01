import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {build} from 'esbuild';import ts from 'typescript';
test('phone conflict preflight stops SMS before creating a challenge; errors fail closed',async()=>{
 const text=readFileSync('app/account/actions.ts','utf8'),sf=ts.createSourceFile('actions.ts',text,99,true,3),fn=sf.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='sendAccountPhoneVerificationOtpAction');
 const src=`const readActionOptionalString=(i,k)=>i[k],normalizePhoneForIdentity=p=>p,getCurrentKingUser=async()=>({auth_user_id:'actor'}),phoneChangeAuthorized=async()=>true,createAuthenticatedSupabaseAuthSessionServerClient=async()=>({}),getConfirmedAuthPhoneMatch=async()=>({ok:true,matches:false}),accountPhoneAvailabilityError=async()=>globalThis.preflight,beginCustomerPhoneOtpChallenge=async()=>{throw Error('Must not create challenge or send SMS')};${fn.getText(sf)}`;
 const r=await build({stdin:{contents:src,loader:'ts',resolveDir:process.cwd()},write:false,format:'esm'});const mod=await import('data:text/javascript;base64,'+Buffer.from(r.outputFiles[0].text).toString('base64'));
 for(const code of ['phone_conflict','verification_unavailable']){globalThis.preflight={code,error:code};assert.equal((await mod.sendAccountPhoneVerificationOtpAction({phone:'+12025552876'})).code,code)}
});

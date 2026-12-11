import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
const APP='6821394475',VERSION='618c4a3b-33d0-4370-a361-0de0ba5c59a8',SOURCE='90cb82aaa45c63930d642fd9a2a70468b9e0957f',OLD_ID='c73d5597-6ec9-43da-8218-98d7396b021e';
const uuid=s=>typeof s==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(s);
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const stable=x=>Array.isArray(x)?'['+x.map(stable).join(',')+']':x&&typeof x==='object'?'{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+stable(x[k])).join(',')+'}':JSON.stringify(x);
const equal=(a,b)=>stable(a)===stable(b);
const check=(v,m)=>{if(!v)throw Error(m)};
export function validateProofs(plan,upload,group,rawUpload,rawGroup){
 check(plan.appId===APP&&plan.versionId===VERSION&&plan.version==='1.0.1'&&/^[1-9]\d*$/.test(plan.targetBuild??'')&&Number.isSafeInteger(Number(plan.targetBuild))&&Number(plan.targetBuild)>117&&plan.appSourceCommit===SOURCE,'PLAN_SCOPE_MISMATCH');
 check(plan.expectedOldBuild==='116'&&plan.expectedOldBuildId===OLD_ID,'OLD_BUILD_GUARD_MISMATCH');
 check(plan.fullFreshNativeGateVerified===true&&/^[a-f0-9]{40}$/.test(plan.orchestrationCommit??'')&&/^[a-f0-9]{64}$/.test(plan.freshGateProofSha256??'')&&/^[a-f0-9]{64}$/.test(plan.familyBindingProofSha256??'')&&upload.orchestrationCommit===plan.orchestrationCommit&&group.orchestrationCommit===plan.orchestrationCommit,'FRESH_FULL_FAMILY_PROVENANCE_REQUIRED');
 check(uuid(plan.targetBuildId),'TARGET_BUILD_ID_REQUIRED');
 check(/^[a-f0-9]{64}$/.test(plan.nativeWholeIPASha256??'')&&/^[a-f0-9]{64}$/.test(plan.signedSdkInventorySha256??''),'SIGNED_ARCHIVE_IPA_PROVENANCE_REQUIRED');
 check(plan.uploadProofSha256===hash(rawUpload)&&plan.groupProofSha256===hash(rawGroup),'PROOF_HASH_MISMATCH');
 check(upload.verified===true&&upload.appSource===SOURCE&&upload.version==='1.0.1'&&String(upload.build)===plan.targetBuild&&upload.upload==='accepted'&&upload.appleProcessing==='VALID'&&upload.appleBuildId===plan.targetBuildId,'VALID_SOURCE_UPLOAD_PROOF_REQUIRED');
 if(plan.originalUploadProofSha256||plan.originalGroupProofSha256)check(/^[a-f0-9]{64}$/.test(plan.originalUploadProofSha256??'')&&/^[a-f0-9]{64}$/.test(plan.originalGroupProofSha256??'')&&upload.originalProofSha256===plan.originalUploadProofSha256&&group.originalProofSha256===plan.originalGroupProofSha256,'SANITIZED_ORIGINAL_PROVENANCE_REQUIRED');
 check(group.verified===true&&group.appSource===SOURCE&&group.version==='1.0.1'&&String(group.build)===plan.targetBuild&&group.appleBuildId===plan.targetBuildId&&group.appleProcessing==='VALID'&&group.testFlightAvailableToExistingGroup===true&&group.noMetadataOrTesterMutation===true&&group.uploadProofSha256===(plan.originalUploadProofSha256??plan.uploadProofSha256),'EXISTING_TESTFLIGHT_PROOF_REQUIRED');
}
export function validateFreshGates(upload,fresh,families,rawUpload){
 check(fresh.verified===true&&fresh.family==='iphone'&&fresh.appSource===SOURCE&&fresh.orchestrationCommit===upload.orchestrationCommit&&fresh.runId===upload.runId&&fresh.currentRunFullSuiteExecuted===true&&fresh.priorTestsReused===false&&fresh.testCases===287&&fresh.hostInvocations===16&&fresh.coldPosPreflightCases===1&&Number.isSafeInteger(fresh.sourceFilesVerified)&&fresh.sourceFilesVerified>0&&fresh.nativeFilesVerified===95&&fresh.bundleFilesVerified===381&&fresh.approvedPrivacySourceRetainedAndBundleRebuiltVerified===true&&fresh.signedSdkInventory?.verified===true&&/^[a-f0-9]{64}$/.test(fresh.signedSdkInventory.wholeIPASha256??'')&&/^[a-f0-9]{64}$/.test(fresh.signedSdkInventory.sha256??'')&&fresh.newStoreTouchTargetsCompiledVerified===true&&fresh.originalVerifierReportSha256===hash(rawUpload)&&fresh.version===upload.version&&fresh.build===upload.build&&fresh.appleProcessing==='VALID','EXACT_FRESH_T_IPHONE_GATE_REQUIRED');
 check(families.verified===true&&families.appSource===SOURCE&&families.orchestrationCommit===upload.orchestrationCommit&&families.currentRunFullSuiteExecuted===true&&families.priorTestsReused===false&&families.testsPerFamily===287&&families.hostsPerFamily===16&&families.coldPosPreflightPerFamily===1&&families.nativeFilesPerFamily===95&&families.bundleFilesPerFamily===381&&families.exactFamilySourceAndBundleMatch===true&&families.iphoneRunId===fresh.runId&&Number.isSafeInteger(families.ipadRunId)&&families.ipadRunId>0&&families.version===upload.version&&families.build===upload.build&&families.bundleBuildId===fresh.bundleBuildId&&families.sourceRows===fresh.sourceFilesVerified&&families.appleProcessing==='VALID'&&families.wholeIPASha256===fresh.signedSdkInventory.wholeIPASha256&&families.signedSdkInventorySha256===fresh.signedSdkInventory.sha256,'EXACT_FRESH_T_BOTH_FAMILY_GATES_REQUIRED');
}
export async function selectDraftBuild({plan,upload,group,rawUpload,rawGroup,request,mode='inspect'}){
 validateProofs(plan,upload,group,rawUpload,rawGroup);check(['inspect','apply'].includes(mode),'MODE_INVALID');
 const versionPath='/v1/appStoreVersions/'+VERSION,selectionPath=versionPath+'/relationships/build',buildPath='/v1/builds/'+plan.targetBuildId;
 async function version(){let r=await request('GET',versionPath+'?include=app');check(r?.data?.id===VERSION&&r.data.type==='appStoreVersions'&&r.data.attributes?.versionString==='1.0.1'&&r.data.attributes?.platform==='IOS'&&r.data.attributes?.appStoreState==='PREPARE_FOR_SUBMISSION'&&r.data.relationships?.app?.data?.id===APP,'DRAFT_VERSION_STATE_OR_APP_MISMATCH');return r.data;}
 async function selected(){let r=await request('GET',versionPath+'/build');check(r?.data?.type==='builds'&&uuid(r.data.id),'SELECTED_BUILD_REQUIRED');return r.data;}
 const beforeVersion=await version(),beforeBuild=await selected();
 check(beforeBuild.id===OLD_ID&&String(beforeBuild.attributes?.version)==='116'||beforeBuild.id===plan.targetBuildId&&String(beforeBuild.attributes?.version)===plan.targetBuild,'CURRENT_SELECTION_DRIFT');
 const target=await request('GET',buildPath+'?include=app,preReleaseVersion'),t=target?.data;
 check(t?.type==='builds'&&t.id===plan.targetBuildId&&String(t.attributes?.version)===plan.targetBuild&&t.attributes?.processingState==='VALID'&&t.attributes?.expired===false&&t.relationships?.app?.data?.id===APP,'LIVE_BUILD_NOT_VALID_FOR_APP');
 const preId=t.relationships?.preReleaseVersion?.data?.id,pre=target?.included?.find(x=>x.type==='preReleaseVersions'&&x.id===preId);
 check(pre?.attributes?.version==='1.0.1'&&pre.attributes?.platform==='IOS','LIVE_MARKETING_VERSION_MISMATCH');
 const receipt={appId:APP,versionId:VERSION,version:'1.0.1',targetBuild:plan.targetBuild,targetBuildId:plan.targetBuildId,sourceCommit:SOURCE,mode,beforeBuild:{id:beforeBuild.id,version:String(beforeBuild.attributes.version)},patched:false,verified:false,attested:false,submitted:false,groupsModified:false,metadataChanged:[],noAutomaticRetry:true};
 if(mode==='inspect'){receipt.status=beforeBuild.id===plan.targetBuildId?'already-selected':'eligible-but-not-selected';return receipt;}
 // Re-read state/selection immediately before the sole mutation. No overwrite of another operator's selected build.
 await version();const fresh=await selected();check(fresh.id===beforeBuild.id,'SELECTION_CHANGED_BEFORE_PATCH');
 if(fresh.id!==plan.targetBuildId){receipt.patchAttempted=true;try{await request('PATCH',selectionPath,{data:{type:'builds',id:plan.targetBuildId}});receipt.patched=true;}catch{receipt.patchResponseUnknown=true;}}
 // Independent GET readback; never replay a PATCH after an ambiguous response.
 let after=await selected(),afterVersion=await version();
 check(after.id===plan.targetBuildId&&String(after.attributes?.version)===plan.targetBuild&&after.attributes?.processingState==='VALID','BUILD_SELECTION_READBACK_FAILED_NO_AUTO_RETRY');
 check(equal(beforeVersion.attributes,afterVersion.attributes),'VERSION_ATTRIBUTES_CHANGED_REVIEW_REQUIRED');
 receipt.verified=true;receipt.status=receipt.patchResponseUnknown?'selected-verified-after-unknown-response':receipt.patched?'selected-and-readback-verified':'already-selected-readback-verified';receipt.afterBuild={id:after.id,version:String(after.attributes.version)};receipt.metadataChanged=receipt.patchAttempted?['relationship.build']:[];return receipt;
}
function appleRequest(env,operations){
 check(env.APP_STORE_CONNECT_APP_ID===APP&&env.APP_STORE_CONNECT_KEY_ID&&env.APP_STORE_CONNECT_ISSUER_ID&&env.APP_STORE_CONNECT_PRIVATE_KEY,'EXISTING_ASC_CONFIGURATION_REQUIRED');
 const encode=x=>Buffer.from(JSON.stringify(x)).toString('base64url');let patches=0;
 return async(method,endpoint,body)=>{check(['GET','PATCH'].includes(method),'METHOD_NOT_ALLOWED');const url=new URL(endpoint,'https://api.appstoreconnect.apple.com');check(url.origin==='https://api.appstoreconnect.apple.com'&&url.pathname.startsWith('/v1/'),'API_ORIGIN_NOT_ALLOWED');if(method==='PATCH'){check(url.pathname==='/v1/appStoreVersions/'+VERSION+'/relationships/build'&&++patches===1,'ONLY_ONE_BUILD_RELATIONSHIP_PATCH_ALLOWED');check(body?.data?.type==='builds'&&uuid(body.data.id)&&Object.keys(body).length===1&&Object.keys(body.data).sort().join(',')==='id,type','PATCH_BODY_SCOPE_INVALID');}
 const now=Math.floor(Date.now()/1000),payload=encode({alg:'ES256',kid:env.APP_STORE_CONNECT_KEY_ID,typ:'JWT'})+'.'+encode({iss:env.APP_STORE_CONNECT_ISSUER_ID,iat:now,exp:now+300,aud:'appstoreconnect-v1'});let token;try{token=payload+'.'+crypto.sign('sha256',Buffer.from(payload),{key:env.APP_STORE_CONNECT_PRIVATE_KEY,dsaEncoding:'ieee-p1363'}).toString('base64url')}catch{throw Error('ASC_SIGNING_CONFIGURATION_UNAVAILABLE')}
 const operation={method,path:url.pathname,status:null,attemptedAt:new Date().toISOString()};operations.push(operation);const r=await fetch(url,{method,redirect:'error',headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(30000)});operation.status=r.status;if(!r.ok)throw Error('ASC_REQUEST_'+r.status);return r.status===204?null:r.json();};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const args=Object.fromEntries(process.argv.slice(2).map(x=>{let i=x.indexOf('=');return[x.slice(2,i),x.slice(i+1)]}));for(let k of['plan','upload','group','out','mode'])check(args[k],'REQUIRED_'+k);check(!fs.existsSync(args.out),'RECEIPT_ALREADY_EXISTS');const plan=JSON.parse(fs.readFileSync(args.plan,'utf8')),rawUpload=fs.readFileSync(args.upload),rawGroup=fs.readFileSync(args.group),operations=[];let result;
 try{result=await selectDraftBuild({plan,upload:JSON.parse(rawUpload),group:JSON.parse(rawGroup),rawUpload,rawGroup,request:appleRequest(process.env,operations),mode:args.mode});}catch(error){result={status:'failed-or-unknown-review-readback-before-any-retry',errorCode:error.message,verified:false,attested:false,submitted:false,noAutomaticRetry:true};process.exitCode=1;}finally{fs.mkdirSync(path.dirname(args.out),{recursive:true});fs.writeFileSync(args.out,JSON.stringify({...result,mutationAttempted:operations.some(x=>x.method==='PATCH'),operations,checkedAt:new Date().toISOString()},null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({status:result.status,verified:result.verified,requests:operations.length,submitted:false,attested:false}));}
}

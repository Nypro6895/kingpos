import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import {glassBrowserServer} from './portable-glass-browser.mjs';

// Compare presentation against the integrated explicit-Save business base.
export const POS_LAYOUT_BASELINE='f1665091bfdc985cdcf0f8cd88083a0cb21553fe';

/** Real POS/Settings/provider/draft hooks. All draft transport attempts remain
 * unacknowledged locally; no finalized receipt, provider or live data exists. */
export async function posLayoutBrowserServer({baseline=false,sourceRef,listenHost='127.0.0.1',rewardsEnabled=true}={}){
 const requests=[];
 const current={id:'00000000-0000-4000-8000-000000000020',label:'Local QA counter',generation:1,role:'staff',topic:'layout-fixture-only',verificationKey:'unused-no-fixture-frames',customerPaired:false,staffOnline:true,canHandover:false,connections:[]};
 const frozen=new Set(sourceRef?['app/pos/pos-desk-client.tsx','app/pos/service-catalog.tsx','app/pos/portable/portable-draft-controls.tsx','app/pos/pos-two-pane.css','app/pos/pos-rapid-mobile-bridge.tsx','app/pos/pos-rapid-mobile.module.css','app/pos/adaptive-pos-workspace.css']:['app/pos/pos-desk-client.tsx','app/pos/service-catalog.tsx','app/pos/portable/portable-draft-controls.tsx','app/pos/portable/device-input-settings.css','components/gift-card/pos-gift-card.tsx','components/rewardlumi/visit-rewards.tsx']);
 const sourcePaths=[...new Set([...frozen,'app/pos/pos-two-pane.css','app/pos/pos-rapid-mobile-bridge.tsx','app/pos/pos-rapid-mobile.module.css','app/pos/adaptive-pos-workspace.css','app/globals.css','components/portable-glass.css','tests/helpers/portable-pos-layout-ui-entry.tsx','tests/helpers/portable-pos-layout-browser.mjs'])].sort();
 const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
 const sourceHashes=()=>Object.fromEntries(sourcePaths.map(relative=>[relative,hash((baseline||sourceRef)&&frozen.has(relative)?execFileSync('git',['show',(sourceRef??POS_LAYOUT_BASELINE)+':'+relative],{windowsHide:true}):fs.readFileSync(relative))]));
 const beforeHashes=sourceHashes();
 const baselinePlugin={name:'frozen-current-pos-layout',setup(builder){
  builder.onLoad({filter:/\.(?:tsx|css)$/},({path:filename})=>{const relative=path.relative(process.cwd(),filename).replaceAll('\\','/');if(!frozen.has(relative))return;return{
   contents:execFileSync('git',['show',(sourceRef??POS_LAYOUT_BASELINE)+':'+relative],{encoding:'utf8',windowsHide:true}),
   resolveDir:path.dirname(filename),loader:filename.endsWith('.tsx')?'tsx':filename.endsWith('.module.css')?'local-css':'css',
  };});
 }};
 const server=await glassBrowserServer({listenHost,entryPoint:'tests/helpers/portable-pos-layout-ui-entry.tsx',buildPlugins:baseline||sourceRef?[baselinePlugin]:[],apiResponse(url,request){
  requests.push({method:request.method,path:url.pathname,query:url.search});
  if(url.pathname==='/api/pos/workstation')return{body:{role:'staff',idSession:{keyId:'00000000-0000-4000-8000-000000000010',generation:'layout-fixture-g1'},current,workstations:[current],serverNow:Date.now()}};
  if(url.pathname==='/api/gift-cards')return{body:{installed:true}};
  if(url.pathname==='/api/rewards')return{body:{view:{enabled:rewardsEnabled,salonId:'00000000-0000-4000-8000-000000000001',salonName:'Local layout QA',available:0,reserved:0,pending:0,offers:[],request:null}}};
  if(url.pathname==='/api/pos/portable/draft'&&request.method==='POST')return{status:503,body:{error:'Local layout QA deliberately keeps its fake draft pending.'}};
  // Existing controls also use POST for read-only state. The shared fixture
  // returns an unsuccessful local response, without manufacturing a live401/403
  // revocation that would exercise a different security scenario.
 }});
 const afterHashes=sourceHashes();
 if(JSON.stringify(beforeHashes)!==JSON.stringify(afterHashes)){await server.close();throw Error('Fixture source changed during compilation; retry at a source freeze');}
 const [bundle,css]=await Promise.all(['/fixture.js','/fixture.css'].map(async relative=>Buffer.from(await(await fetch(server.origin+relative)).arrayBuffer())));
 return{...server,requests,manifest:{kind:'real-react-pos-layout',compiledAt:new Date().toISOString(),sourceHashes:afterHashes,bundleSha256:hash(bundle),cssSha256:hash(css),sourceStableAcrossCompile:true,baseline:sourceRef??(baseline?POS_LAYOUT_BASELINE:null),actual:['PosDeskClient','PortableWorkspaceStateProvider','usePortableDraft','PortableWorkspaceTabs','DeviceInputSettings','ServiceCatalog','PortableGlassTheme','opt-in actual PosRapidMobileBridge and Portable page CSSmodule classes'],boundaries:['Next navigation/image/link','Supabase provider unavailable','server actions unavailable','synthetic staff admission and draft token;503 local draft acknowledgement','Gift installed read without financial session; zero-balance Rewards quote','Portable page JSX wrapper mirrors actual class bindings; not authenticated RSC layout'],excludedAcceptance:['full Next rendering','hosted/provider','Gift/payment mutations','Electron binary','native/physical iPad']}};
}

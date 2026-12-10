import {execFileSync} from 'node:child_process';
import path from 'node:path';
import {glassBrowserServer} from './portable-glass-browser.mjs';

export const POS_LAYOUT_BASELINE='8ddad78ce0a4d125a9dee1331dc57503196bb623';

/** Real POS/Settings/provider/draft hooks. All draft transport attempts remain
 * unacknowledged locally; no finalized receipt, provider or live data exists. */
export async function posLayoutBrowserServer({baseline=false,listenHost='127.0.0.1'}={}){
 const requests=[];
 const current={id:'00000000-0000-4000-8000-000000000020',label:'Local QA counter',generation:1,role:'staff',topic:'layout-fixture-only',verificationKey:'unused-no-fixture-frames',customerPaired:false,staffOnline:true,canHandover:false,connections:[]};
 const frozen=new Set(['app/pos/pos-desk-client.tsx','app/pos/service-catalog.tsx','app/pos/portable/portable-draft-controls.tsx','app/pos/portable/device-input-settings.css','components/gift-card/pos-gift-card.tsx','components/rewardlumi/visit-rewards.tsx']);
 const baselinePlugin={name:'frozen-current-pos-layout',setup(builder){
  builder.onLoad({filter:/\.(?:tsx|css)$/},({path:filename})=>{const relative=path.relative(process.cwd(),filename).replaceAll('\\','/');if(!frozen.has(relative))return;return{
   contents:execFileSync('git',['show',POS_LAYOUT_BASELINE+':'+relative],{encoding:'utf8',windowsHide:true}),
   resolveDir:path.dirname(filename),loader:filename.endsWith('.tsx')?'tsx':'css',
  };});
 }};
 const server=await glassBrowserServer({listenHost,entryPoint:'tests/helpers/portable-pos-layout-ui-entry.tsx',buildPlugins:baseline?[baselinePlugin]:[],apiResponse(url,request){
  requests.push({method:request.method,path:url.pathname,query:url.search});
  if(url.pathname==='/api/pos/workstation')return{body:{role:'staff',idSession:{keyId:'00000000-0000-4000-8000-000000000010',generation:'layout-fixture-g1'},current,workstations:[current],serverNow:Date.now()}};
  if(url.pathname==='/api/gift-cards')return{body:{installed:true}};
  if(url.pathname==='/api/rewards')return{body:{view:{enabled:true,salonId:'00000000-0000-4000-8000-000000000001',salonName:'Local layout QA',available:0,reserved:0,pending:0,offers:[],request:null}}};
  if(url.pathname==='/api/pos/portable/draft'&&request.method==='POST')return{status:503,body:{error:'Local layout QA deliberately keeps its fake draft pending.'}};
  // Existing controls also use POST for read-only state. The shared fixture
  // returns an unsuccessful local response, without manufacturing a live401/403
  // revocation that would exercise a different security scenario.
 }});
 return{...server,requests,manifest:{kind:'real-react-pos-layout',baseline:baseline?POS_LAYOUT_BASELINE:null,actual:['PosDeskClient','PortableWorkspaceStateProvider','usePortableDraft','PortableWorkspaceTabs','DeviceInputSettings','ServiceCatalog','PortableGlassTheme'],boundaries:['Next navigation/image/link','Supabase provider unavailable','server actions unavailable','synthetic staff admission and draft token;503 local draft acknowledgement','Gift installed read without financial session; zero-balance Rewards quote'],excludedAcceptance:['full Next rendering','hosted/provider','Gift/payment mutations','Electron binary','native/physical iPad']}};
}

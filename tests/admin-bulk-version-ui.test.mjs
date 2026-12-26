import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';
import ts from 'typescript';

function load(file,dependencies={}){
  const code=ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const exports={};
  new Function('exports','require',code)(exports,key=>dependencies[key]??{});
  return exports;
}

test('Admin selection submits the observed microseconds and never adopts an unseen revision after refresh',async t=>{
  const types=load('types/platform-admin.ts'),P=types.PLATFORM_ADMIN_PERMISSIONS;
  const permissions=[P.dashboardRead,P.inboxRead,P.inboxManage,P.reportsRead,P.reportsAssign];
  const calls=[];
  const {dashboardBulkAssignAction}=load('app/(app)/admin/dashboard/actions.ts',{
    'next/cache':{revalidatePath:()=>{}},
    '@/types/platform-admin':types,
    '@/lib/platform-admin/validation':load('lib/platform-admin/validation.ts',{'@/types/platform-admin':types}),
    '@/lib/platform-admin/auth':{requirePlatformAdmin:async()=>({permissions})},
    '@/lib/platform-admin/rpc':{callPlatformAdminRpc:async(name,args)=>{
      assert.equal(name,'assign_reviewed_dashboard_item');
      calls.push(args);
      if(args.p_id.endsWith('3'))throw Error('Synthetic interrupted response');
      return !args.p_id.endsWith('2');
    }},
  });
  const bundle=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
    import {createRoot} from 'react-dom/client';
    import {DashboardWorkspace} from './app/(app)/admin/dashboard/dashboard-workspace';
    import {filterDashboardQueue,parseDashboardFilters} from './lib/admin-dashboard-model';
    const root=createRoot(document.getElementById('root'));
    const filters=parseDashboardFilters({});
    const id=n=>'45000000-1234-4534-9325-'+String(n).padStart(12,'0');
    const time='2026-12-20T15:00:00.';
    const item=(n,kind,version)=>({kind,id:id(n),version:time+version+'Z',title:'Sample '+n,reference:'Request '+n,
      preview:'Fixture',href:'/admin',status:'new',priority:'normal',createdAt:time+'000000Z',assignedUserId:null,assignee:null});
    window.renderQueue=(changed=false)=>{
      const sources=[{kind:'inbox',error:null,items:[item(1,'inbox',changed?'123999':'123001'),item(2,'inbox','123002')]},
        {kind:'cases',error:null,items:[item(3,'cases','123003')]}];
      root.render(<DashboardWorkspace sources={sources} filters={filters} queue={filterDashboardQueue(sources,filters,id(99))}
        loadedAt={changed?'2026-12-20T16:00:01Z':'2026-12-20T16:00:00Z'} userId={id(99)} permissions={${JSON.stringify(permissions)}}/>);
    };
    window.renderQueue();
  `},bundle:true,write:false,jsx:'automatic',plugins:[{name:'local-admin-fixture',setup(b){
    b.onResolve({filter:/^(next\/link|next\/navigation|@\/components\/navigation-form|\.\/actions|\.\/dashboard-detail)$/},args=>({path:args.path,namespace:'fixture'}));
    b.onLoad({filter:/.*/,namespace:'fixture'},()=>({loader:'tsx',resolveDir:process.cwd(),contents:`
      export default function Link({href,children}){return <a href={href}>{children}</a>}
      export const NavigationForm=({children})=><form>{children}</form>,NavigationSubmitButton=({children})=><button>{children}</button>;
      export const dashboardBulkAssignAction=form=>window.submitFixture([...form.entries()]);
      export const useRouter=()=>({refresh:()=>{},push:()=>{}}),DashboardDetailPanel=()=>null;
    `}));
  }}]});
  const browser=await chromium.launch(process.env.TEST_BROWSER_PATH?{executablePath:process.env.TEST_BROWSER_PATH}:{channel:process.platform==='win32'?'msedge':'chrome'});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:900,height:650}});
  page.setDefaultTimeout(5000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>r.abort());
  await page.exposeFunction('submitFixture',async entries=>{
    const form=new FormData();
    for(const [k,v] of entries)form.set(k,v);
    return dashboardBulkAssignAction(form);
  });
  await page.setContent('<!doctype html><div class="admin-workspace"><main class="admin-home"><div id="root"></div></main></div>');
  for(const name of ['admin','admin-workspace'])await page.addStyleTag({content:readFileSync('app/(app)/admin/'+name+'.css','utf8')});
  await page.addScriptTag({content:bundle.outputFiles[0].text});
  const select=page.getByRole('checkbox',{name:'Select all assignable items on this page'});
  await select.check();
  const selection=page.locator('.dashboard-bulk-form input[name="selection"]');
  const original=JSON.parse(await selection.inputValue());
  assert.equal(original.length,3);
  await page.getByPlaceholder('Assignment reason…').fill('Review incoming requests');
  await page.getByRole('button',{name:'Take unassigned'}).click();
  assert.equal(calls.length,0);
  await page.getByRole('button',{name:'Confirm action'}).click();
  await page.locator('.dashboard-result').getByText(/1 of 3 updated/).waitFor();
  assert.match(await page.locator('.dashboard-result').innerText(),/Changed or ineligible selections.*Could not confirm selections/);
  assert.deepEqual(calls.map(c=>({id:c.p_id,kind:c.p_kind,version:c.p_expected_updated_at})),original);
  assert.ok(calls.every(c=>c.p_assignment==='me'&&c.p_expected_updated_at.endsWith(c.p_id.slice(-1)+'Z')));
  if(!await select.isChecked())await select.check();
  await page.evaluate(()=>{window.renderQueue(true);return new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())))});
  const after=await selection.count()?JSON.parse(await selection.inputValue()):[];
  assert.ok(!after.some(row=>row.version.endsWith('123999Z')),'a selected row must not inherit the refreshed version until it is reselected');
  assert.deepEqual(after,original.filter(row=>!row.id.endsWith('1')),'unmodified selections must survive the same refresh');
  await page.locator('tbody input[type=checkbox]:not(:checked)').check();
  assert.ok(JSON.parse(await selection.inputValue()).some(row=>row.version.endsWith('123999Z')));
  for(const [width,height] of [[320,568],[360,800],[375,812],[390,844],[414,896],[430,932],[768,1024],[820,1180],[1024,1366],[568,320],[800,360],[812,375],[844,390],[896,414],[932,430],[1024,768],[1180,820],[1366,1024],[900,650],[1280,800],[1366,768],[1440,960],[1920,1080]]){
    await page.setViewportSize({width,height});
    const visible=await page.getByRole('button',{name:'Take unassigned'}).boundingBox();
    assert.ok(visible && visible.x>=0 && visible.x+visible.width<=width+1,`assignment is visible at ${width}x${height}`);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false,`page overflow at ${width}x${height}`);
  }
  const previousCalls=calls.length;
  const missingVersion=new FormData();
  missingVersion.set('selection',JSON.stringify([original[0],{...original[1],version:undefined}]));
  missingVersion.set('assignment','me');missingVersion.set('reason','Fixture review');
  assert.equal((await dashboardBulkAssignAction(missingVersion)).ok,false);
  assert.equal(calls.length,previousCalls,'validate the whole selection before the first write');
  assert.deepEqual(errors,[]);
});

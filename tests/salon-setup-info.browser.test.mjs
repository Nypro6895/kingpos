import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, mkdirSync } from 'node:fs';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';

const browserPath = process.env.TEST_BROWSER_PATH || ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
const sid = '00000000-0000-4000-8000-000000000003';
const aid = '00000000-0000-4000-8000-000000000001';

test('salon info browser recovers unknown creation and partial save; inline claim keeps the existing salon and required ownership boundary', { skip: !browserPath, timeout: 120000 }, async () => {
  const modules = {
    '@/components/experience-scope': `export const useExperienceScope=()=>{const viewerId=new URL(location.href).searchParams.get('viewer')||'viewer-a';return {context:{viewerId,scope:'v3:'+viewerId,authenticated:true}}};`,
    '@/components/workspace-language': `export const useWorkspaceLocale=()=>new URL(location.href).searchParams.get('vi')?'vi-VN':'en-US';export const WorkspaceText=({text})=>text;`,
    '@/app/settings/salon-list-actions': `
      export async function loadSettingsSalonList(accountId){return {accountId:accountId||'${aid}',accounts:[{id:'${aid}',name:'Personal owner account',canCreate:true}],canCreate:true,salons:[]};}
      export async function createSettingsSalon(accountId,key,form){const q=window.qa;const found=q.created.find(item=>item.key===key);q.createCalls.push({accountId,key,values:Object.fromEntries(form)});if(!found)q.created.push({key,id:'${sid}'});q.save();if(q.scenario==='unknown'&&!q.failed){q.failed=true;q.save();throw new Error('Connection lost after creation');}return {ok:true,salonId:'${sid}'};}
    `,
    '@/app/settings/direct-settings-actions': `
      export async function loadDirectSettings(kind,salonId){return {kind,salonId,canManage:window.qa.scenario!=='readonly',setting:{business_name:'Existing salon',phone:'2625550148',address_line1:'123 Main St',address_line2:'',city:'Brookfield',state:'WI',postal_code:'53005',business_description:'Existing description',public_discovery_enabled:false}};}
      export async function saveDirectSalonProfile(salonId,input){const q=window.qa;q.saveCalls.push({salonId,input});if(q.scenario==='partial'&&!q.failed){q.failed=true;q.save();return {ok:false,error:'Description could not save'};}q.save();return {ok:true};}
    `,
    '@/lib/business-claim-client': `export async function findBusinessClaimMatches(input){return {error:null,matches:window.qa.scenario==='claim'?[{salon_id:'${sid}',name:'Existing profile',phone:'2625550148',address:'123 Main St',unclaimed:true,phone_match:true,address_match:true}]:[]};}`,
    '@/lib/app-local-host': `export const appLocalRequestId=()=>crypto.randomUUID();`,
    '@/app/claim/actions': `
      export async function loadSalonSetupClaim(salonId){window.qa.claimReads.push(salonId);return {salon:{id:salonId,name:'Existing profile',phone:'2625550148',address:'123 Main St',imageUrl:null},mode:window.qa.managed?'support':'phone',deliveryMethods:{sms:true,call:true},canManage:!!window.qa.managed,request:window.qa.request||null};}
      export async function beginBusinessClaimAction(salonId,channel,authorized){if(!authorized)throw new Error('Authority confirmation required');window.qa.sends.push({salonId,channel,authorized});window.qa.request={id:'claim-request',status:'otp_pending',channel,supportReportId:null};window.qa.save();return {requestId:'claim-request',error:null};}
      export async function confirmBusinessClaimAction(requestId,code){window.qa.confirmed.push({requestId,code});window.qa.save();return code==='123456'?{status:'approved',error:null}:{status:null,error:'Incorrect code'};}
      export async function requestBusinessClaimSupportAction(salonId,form){window.qa.support.push({salonId,reason:form.get('reason')});window.qa.request={id:'claim-request',status:'waiting',channel:'support',supportReportId:null};window.qa.save();return {error:null};}
    `,
    'next/image': `import React from 'react';export default function Image({unoptimized,...props}){return <img {...props}/>;}`,
  };
  const entry = `
    import React,{useState,useCallback} from 'react';import {createRoot} from 'react-dom/client';
    import {InfoStep} from './app/salon-setup/info-step';
    const scenario=new URL(location.href).searchParams.get('scenario')||'new';
    const prior=JSON.parse(sessionStorage.getItem('qa:log')||'null');
    window.qa={scenario,created:[],createCalls:[],saveCalls:[],claimReads:[],sends:[],confirmed:[],support:[],saved:[],failed:false,...prior};
    window.qa.save=()=>sessionStorage.setItem('qa:log',JSON.stringify(window.qa));
    function App(){const [busy,setBusy]=useState(false),[name,onName]=useState(''),[label,onActionLabel]=useState('Save & continue'),[claim,onClaimChange]=useState(false),[done,setDone]=useState(false);
      const saved=useCallback(async id=>{window.qa.saved.push(id);window.qa.save();setDone(true)},[]);
      return <main className='su-wizard'><h1>{claim?'Is this your salon?':'Salon information'}</h1><output>{name}</output>{done?<p role='status'>Step completed</p>:<><InfoStep salonId={['existing','readonly'].includes(scenario)?'${sid}':''} accountId='${aid}' formId='info' busy={busy} setBusy={setBusy} onSaved={saved} onError={()=>{}} onName={onName} onActionLabel={onActionLabel} onClaimChange={onClaimChange}/><footer><button form='info' type='submit' disabled={busy}>{label}</button></footer></>}</main>;
    }createRoot(document.getElementById('root')).render(<App/>);
  `;
  const bundle = await build({ stdin: { contents: entry, resolveDir: process.cwd(), loader: 'tsx' }, bundle: true, write: false, outdir: 'fixture', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' }, plugins: [{ name: 'fixture', setup(builder) {
    for (const [path, contents] of Object.entries(modules)) {
      builder.onResolve({ filter: new RegExp(`^${path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }, () => ({ path, namespace: 'mock' }));
      builder.onLoad({ filter: new RegExp(`^${path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`), namespace: 'mock' }, () => ({ contents, loader: 'tsx', resolveDir: process.cwd() }));
    }
  }}] });
  const js = bundle.outputFiles.find(file => file.path.endsWith('.js')).text;
  const base = `.su-wizard{font:14px Arial;color:#24312c;max-width:960px;margin:auto;padding:24px;box-sizing:border-box}*{box-sizing:border-box}.su-columns{display:grid;grid-template-columns:1.45fr 1fr;gap:30px}.su-grid{display:grid;grid-template-columns:1fr 1fr;gap:16px}.su-field{display:grid;gap:8px;min-width:0}.su-field input,.su-field select,.su-field textarea{font:inherit;width:100%;padding:10px 12px;border:1px solid #d8e1dd;border-radius:8px;min-height:46px;min-width:0}.su-box,.su-note{padding:20px;border:1px solid #d8e1dd;border-radius:12px}.su-note{background:#eef6f3}.su-muted{color:#63746f}.su-row{display:flex;align-items:center;gap:10px}.su-between{display:flex;justify-content:space-between;gap:10px}.su-check{width:20px;height:20px;flex:none}.su-secondary,footer button{padding:10px 14px;min-height:44px}.su-link{border:0;background:none;color:#087f76;min-height:44px;padding:0;cursor:pointer;display:inline-flex;align-items:center}.su-info-send button{white-space:normal}footer{margin-top:24px}footer button{background:#da5c20;color:white;border:0;border-radius:8px}input:disabled,fieldset:disabled{cursor:default}@media(max-width:759px){.su-columns{grid-template-columns:1fr;gap:20px}.su-wizard{padding:16px}}`;
  const css = base + bundle.outputFiles.filter(file => file.path.endsWith('.css')).map(file => file.text).join('\n');
  const server = createServer((req, res) => {
    if (req.url.startsWith('/bundle.js')) { res.setHeader('Content-Type', 'application/javascript'); res.end(js); }
    else if (req.url.startsWith('/style.css')) { res.setHeader('Content-Type', 'text/css'); res.end(css); }
    else if (req.url.startsWith('/api/location/suggestions')) { res.setHeader('Content-Type', 'application/json'); res.end('{"suggestions":[],"available":false}'); }
    else { res.setHeader('Content-Type', 'text/html'); res.end('<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>'); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ executablePath: browserPath, headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const required = [
    ['name', 'Complete salon', 'Enter the salon name.'],
    ['phone', '2625550148', 'Enter the salon phone number.'],
    ['address_line1', '123 Main St', 'Enter the street address.'],
    ['city', 'Brookfield', 'Enter the city.'],
    ['state', 'WI', 'Enter the state.'],
    ['postal_code', '53005', 'Enter the ZIP code.'],
    ['business_description', 'Salon services in Brookfield.', 'Add a short salon introduction.'],
  ];
  async function fillRequired(name) {
    for (const [field, value] of required) await page.locator(`[name="${field}"]`).fill(field === 'name' ? name : value);
  }
  try {
    await page.goto(`${origin}/?scenario=unknown`);
    await page.getByLabel('Salon name', { exact: true }).waitFor();
    for (const [field, value, message] of required) {
      await page.locator(`[name="${field}"]`).fill('   ');
      await page.getByRole('button', { name: 'Save & continue', exact: true }).click();
      await page.getByRole('alert').filter({ hasText: message }).waitFor();
      await page.waitForFunction(field => document.activeElement?.getAttribute('name') === field, field);
      assert.equal(await page.evaluate(() => window.qa.createCalls.length), 0, `${field} must be validated before creation`);
      assert.equal(await page.evaluate(() => window.qa.saveCalls.length), 0, `${field} must be validated before saving`);
      await page.locator(`[name="${field}"]`).fill(field === 'name' ? 'New salon draft' : value);
    }
    await page.getByRole('button', { name: 'Save & continue', exact: true }).click();
    await page.getByRole('alert').filter({ hasText: 'Connection lost' }).waitFor();
    const key = await page.evaluate(() => window.qa.createCalls[0].key);
    await page.goto(`${origin}/?scenario=unknown&viewer=viewer-b`);
    assert.equal(await page.getByLabel('Salon name', { exact: true }).inputValue(), '', 'another viewer must not see the first viewer draft');
    await page.goto(`${origin}/?scenario=unknown`);
    await page.reload();
    await page.getByText('The previous creation result is unconfirmed.').waitFor();
    assert.equal(await page.getByLabel('Salon name', { exact: true }).inputValue(), 'New salon draft');
    assert.equal(await page.getByLabel('Salon name', { exact: true }).isDisabled(), true);
    await page.getByRole('button', { name: 'Save & continue', exact: true }).click();
    await page.getByText('Step completed', { exact: true }).waitFor();
    let result = await page.evaluate(() => ({ created: window.qa.created, calls: window.qa.createCalls, saved: window.qa.saved }));
    assert.equal(result.created.length, 1); assert.equal(result.calls.length, 2);
    assert.equal(result.calls[1].key, key); assert.equal(result.calls[1].accountId, aid); assert.deepEqual(result.saved, [sid]);

    await page.evaluate(() => sessionStorage.clear());
    await page.goto(`${origin}/?scenario=partial`);
    await fillRequired('Partial contact details');
    await page.getByRole('button', { name: 'Save & continue', exact: true }).click();
    await page.getByRole('alert').filter({ hasText: 'Description could not save' }).waitFor();
    await page.reload();
    await page.getByText('Your salon has been created.').waitFor();
    await page.getByRole('button', { name: 'Save & continue', exact: true }).click();
    await page.getByText('Step completed', { exact: true }).waitFor();
    result = await page.evaluate(() => ({ createCalls: window.qa.createCalls.length, saveCalls: window.qa.saveCalls.length }));
    assert.equal(result.createCalls, 1); assert.equal(result.saveCalls, 2);

    await page.evaluate(() => sessionStorage.clear());
    await page.goto(`${origin}/?scenario=legacy-unknown`);
    await page.getByLabel('Salon name', { exact: true }).waitFor();
    await page.evaluate(() => {
      const key = Object.keys(sessionStorage).find(key => key.startsWith('reylumi:salon-setup:info:'));
      const draft = JSON.parse(sessionStorage.getItem(key));
      draft.values.name = 'Legacy uncertain salon'; draft.uncertain = true;
      sessionStorage.setItem(key, JSON.stringify(draft));
      window.qa.created.push({ key: draft.requestKey, id: '00000000-0000-4000-8000-000000000003' }); window.qa.save();
    });
    await page.reload();
    await page.getByText('The previous creation result is unconfirmed.').waitFor();
    await page.getByRole('button', { name: 'Save & continue', exact: true }).click();
    await page.getByRole('alert').filter({ hasText: 'Enter the salon phone number.' }).waitFor();
    assert.equal(await page.locator('[name="phone"]').isDisabled(), false);
    assert.equal(await page.evaluate(() => window.qa.created.length), 1, 'recover the existing legacy request rather than creating a second salon');
    assert.equal(await page.evaluate(() => window.qa.saveCalls.length), 0, 'incomplete recovered information must not save');
    await fillRequired('Legacy uncertain salon');
    await page.getByRole('button', { name: 'Save & continue', exact: true }).click();
    await page.getByText('Step completed', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.qa.createCalls.length), 1);

    await page.evaluate(() => sessionStorage.clear());
    await page.goto(`${origin}/?scenario=claim`);
    await page.getByLabel('Salon name', { exact: true }).fill('Unrelated new form name');
    await page.getByLabel('Salon phone', { exact: true }).fill('2625550148');
    await page.getByRole('button', { name: 'This is my salon', exact: true }).click();
    await page.getByText('Verify the salon phone', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Send SMS code', exact: true }).last().click();
    assert.equal(await page.evaluate(() => window.qa.sends.length), 0);
    await page.getByLabel('I own this salon or am authorized to manage it.').check();
    await page.getByRole('button', { name: 'Send SMS code', exact: true }).last().click();
    await page.getByLabel(/^Verification code/).fill('123456');
    await page.getByRole('button', { name: 'Confirm code', exact: true }).click();
    await page.getByText('Step completed', { exact: true }).waitFor();
    result = await page.evaluate(() => ({ saved: window.qa.saved, creates: window.qa.createCalls.length, writes: window.qa.saveCalls.length, sends: window.qa.sends, reads: window.qa.claimReads }));
    assert.deepEqual(result.saved, [sid]); assert.equal(result.creates, 0); assert.equal(result.writes, 0);
    assert.equal(result.sends[0].salonId, sid); assert.ok(result.reads.every(id => id === sid));

    await page.evaluate(() => sessionStorage.clear());
    await page.goto(`${origin}/?scenario=readonly`);
    await page.getByLabel('Salon name', { exact: true }).waitFor();
    assert.equal(await page.getByLabel('Salon name', { exact: true }).isDisabled(), true);
    await page.getByRole('button', { name: 'Save & continue', exact: true }).click();
    await page.getByRole('alert').filter({ hasText: 'You do not have permission to save this salon.' }).waitFor();
    assert.equal(await page.evaluate(() => window.qa.createCalls.length + window.qa.saveCalls.length), 0, 'read-only access must not create or edit');

    await page.evaluate(() => sessionStorage.clear());
    await page.goto(`${origin}/?scenario=existing&vi=1`);
    await page.getByLabel('Tên salon', { exact: true }).waitFor();
    assert.equal(await page.getByLabel('Tên salon', { exact: true }).inputValue(), 'Existing salon');
    const existing = await page.locator('form#info').evaluate(form => Object.fromEntries(new FormData(form)));
    for (const [field] of required) {
      await page.locator(`[name="${field}"]`).fill('   ');
      await page.getByRole('button', { name: 'Lưu & tiếp tục', exact: true }).click();
      await page.waitForFunction(field => document.activeElement?.getAttribute('name') === field, field);
      assert.equal(await page.evaluate(() => window.qa.saveCalls.length), 0, `existing ${field} must be validated before save`);
      await page.locator(`[name="${field}"]`).fill(existing[field]);
    }
    for (const [width, height] of [[320,700],[360,780],[375,812],[390,844],[414,896],[430,932],[768,1024],[820,1180],[1024,768],[1280,800],[1366,768],[1440,900],[1920,1080],[844,390]]) {
      await page.setViewportSize({ width, height });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `Overflow at ${width}×${height}`);
      if (width <= 759) {
        const phone = await page.locator('[name="phone"]').boundingBox(), street = await page.locator('[name="address_line1"]').boundingBox();
        assert.ok(street.y >= phone.y + phone.height, `Phone and street must be on separate rows at ${width}px`);
      }
    }
    mkdirSync('artifacts/salon-setup-info', { recursive: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: 'artifacts/salon-setup-info/info-390.png', fullPage: true });
    const reset = await page.evaluate(() => {
      sessionStorage.setItem('reylumi:salon-setup:info:test', 'own'); sessionStorage.setItem('business-create-draft', 'unscoped');
      window.dispatchEvent(new CustomEvent('reylumi:experience-reset', { detail: { reason: 'workspace' } }));
      const preserved = sessionStorage.getItem('reylumi:salon-setup:info:test');
      window.dispatchEvent(new CustomEvent('reylumi:experience-reset', { detail: { reason: 'logout' } }));
      return { preserved, cleared: sessionStorage.getItem('reylumi:salon-setup:info:test'), unscoped: sessionStorage.getItem('business-create-draft') };
    });
    assert.deepEqual(reset, { preserved: 'own', cleared: null, unscoped: 'unscoped' });
    assert.deepEqual(errors, []);
  } finally { await context.close(); await browser.close(); await new Promise(resolve => server.close(resolve)); }
});

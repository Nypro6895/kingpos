import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdirSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { build } from 'esbuild';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';
import { createServer } from 'node:http';
import { chromium } from 'playwright-core';

// Actual components/CSS in Chromium with explicit viewport events. This does
// not claim a physical keyboard or Safari/WKWebView device acceptance.
const evidence = resolve('artifacts/all-pending-release-20261201/customer-keyboard');
let browser, server, address;
before(async () => {
  mkdirSync(evidence, { recursive: true });
  const entry = `
    import React,{Activity,StrictMode,useState,useEffect}from'react';
    import{flushSync}from'react-dom';import{createRoot}from'react-dom/client';
    import{CustomerFormActions}from'./app/customers/customer-form-actions';
    import{CustomerForm}from'./app/customers/customer-form';
    import{installMobileViewport}from'./lib/mobile-viewport';
    window.keyboard=(height,scale=1,top=0)=>{if(!visualViewport)return;Object.defineProperty(visualViewport,'height',{configurable:true,get:()=>height});Object.defineProperty(visualViewport,'scale',{configurable:true,get:()=>scale});Object.defineProperty(visualViewport,'offsetTop',{configurable:true,get:()=>top});visualViewport.dispatchEvent(new Event('resize'))};
    window.saved=[];
    function App(){const[view,setView]=useState('A'),[mounted,setMounted]=useState(true);
      useEffect(()=>installMobileViewport(document),[]);
      window.changeView=value=>flushSync(()=>setView(value));window.removeForms=()=>flushSync(()=>setMounted(false));
      const query=new URLSearchParams(location.search),real=query.has('real'),create=query.has('create');
      const customer={id:'40000000-0000-4000-8000-000000000001',name:'QA Customer',phone:'2025550101',email:'qa@example.invalid',notes:'Original legacy',staff_notes:'Original staff',internal_notes:'Original owner',status:'active'};
      return <><h1>{view==='other'?'Customers':'Customer form'}</h1>{real?<CustomerForm mode={create?'create':'edit'} customer={create?undefined:customer} action={async data=>{window.saved.push(Object.fromEntries(data.entries()))}}/>:mounted?['A','B'].map(id=><Activity key={id} mode={view===id||view==='both'?'visible':'hidden'}><div className='fixture-scrollport'><form data-form={id}><label>Name {id}<input aria-label={'Name '+id} defaultValue=''/></label><div className='fixture-space'/><CustomerFormActions><a href='#customers' onClick={event=>{event.preventDefault();setView('other')}}>Cancel {id}</a><button type='button'>Save {id}</button></CustomerFormActions></form></div></Activity>):null}<nav className='workspace-mobile-nav' data-iphone-glass='true'>Today · Bookings · More</nav></>;
    }createRoot(document.getElementById('root')).render(location.search.includes('strict')?<StrictMode><App/></StrictMode>:<App/>);
  `;
  const result = await build({ stdin: { contents: entry, resolveDir: process.cwd(), loader: 'tsx' }, bundle: true, write: false, format: 'iife', jsx: 'automatic', plugins: [{ name: 'customer-ui-only-seams', setup(b) {
    b.onResolve({ filter: /\.css$/ }, ({ path }) => ({ path, namespace: 'fixture-css' }));
    b.onLoad({ filter: /.*/, namespace: 'fixture-css' }, () => ({ contents: '' }));
    b.onResolve({ filter: /^(next\/link|@\/components\/workspace-language)$/ }, ({ path }) => ({ path, namespace: 'fixture-ui' }));
    b.onLoad({ filter: /.*/, namespace: 'fixture-ui' }, ({ path }) => ({ resolveDir: process.cwd(), loader: 'tsx', contents: `import React from 'react';` + (path === 'next/link' ? `export default function Link({href,children,...p}){return <a href={href} {...p}>{children}</a>}` : `export const WorkspaceText=({text})=><>{text}</>;export const useWorkspaceTranslation=()=>text=>text`) }));
    b.onResolve({ filter: /^\.\/actions$/ }, args => args.importer.replaceAll('\\', '/').endsWith('/customers/customer-identity-fields.tsx') ? { path: args.path, namespace: 'fixture-identity-read' } : undefined);
    b.onLoad({ filter: /.*/, namespace: 'fixture-identity-read' }, () => ({ contents: 'export async function searchCustomerMatches(){return []}' }));
  } }] });
  const inputCSS = readFileSync('app/globals.css', 'utf8') + '\n' + readFileSync('app/customers/customer-form.css', 'utf8') + '\n' + readFileSync('components/iphone-glass-nav.css', 'utf8');
  const css = await postcss([tailwind({ base: process.cwd(), optimize: true })]).process(inputCSS, { from: resolve('app/globals.css') });
  const html = '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>' + css.css + 'body{margin:16px;font:16px system-ui}.fixture-scrollport input{display:block;min-height:46px;margin:12px 0;font:16px system-ui}form{padding:20px;margin:0 0 100px}.fixture-scrollport{height:calc(100dvh - 100px);overflow:auto}.fixture-space{height:1000px}.workspace-mobile-nav{position:fixed;bottom:0;left:0;right:0;min-height:54px;background:white;border-top:1px solid #aaa}.customer-form-actions{scroll-margin:12px}</style><div id="root"></div><script>' + result.outputFiles[0].text.replaceAll('</script', '<\\/script') + '</script>';
  server = createServer((req, res) => { res.setHeader('Content-Type', 'text/html'); res.end(html); });
  await new Promise(r => server.listen(0, '127.0.0.1', r)); address = 'http://127.0.0.1:' + server.address().port;
  const executablePath = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
  browser = await chromium.launch({ executablePath, headless: true });
});
after(async () => { await browser?.close(); if (server) await new Promise(r => server.close(r)); });
const footer = (page, id = 'A') => page.locator(`[data-form=${id}] .customer-form-actions`);
const frames = page => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
const navVisible = page => page.waitForFunction(() => { const s = getComputedStyle(document.querySelector('nav')); return s.display !== 'none' && s.visibility === 'visible'; });

test('Customer Cancel clears retained footer state and restores modern navigation after keyboard closes', async () => {
  const page = await browser.newPage({ viewport: { width: 428, height: 926 } });
  try {
    await page.goto(address); await page.getByRole('textbox', { name: 'Name A' }).fill('Unsaved QA draft');
    await page.evaluate(() => keyboard(460)); await page.waitForFunction(() => document.querySelector('[data-form=A] .customer-form-actions').dataset.keyboardOpen === 'true');
    const bounds = await footer(page).boundingBox(); assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= 461, JSON.stringify(bounds));
    await page.screenshot({ path: evidence + '/overlay-keyboard-actions.png' });
    await page.getByRole('link', { name: 'Cancel A' }).click(); await page.getByRole('heading', { name: 'Customers' }).waitFor();
    // Deliberately no closing resize: Activity must release its own DOM state.
    assert.equal(await footer(page).getAttribute('data-keyboard-open'), null);
    assert.equal(await footer(page).evaluate(e => e.style.getPropertyValue('--customer-keyboard-inset')), '');
    assert.equal(await page.locator('[data-form=A] input').evaluate(e => e.isConnected && e.value), 'Unsaved QA draft');
    await page.evaluate(() => keyboard(926)); await navVisible(page);
    await page.evaluate(() => changeView('A')); await page.getByRole('textbox', { name: 'Name A' }).waitFor();
    assert.equal(await page.getByRole('textbox', { name: 'Name A' }).inputValue(), 'Unsaved QA draft');
    await page.screenshot({ path: evidence + '/retained-draft-after-cancel.png' });
  } finally { await page.close(); }
});

test('Queued frames, Activity hide/show and StrictMode cannot resurrect hidden footer keyboard ownership', async () => {
  const page = await browser.newPage({ viewport: { width: 428, height: 926 } });
  try {
    await page.goto(address + '/?strict'); await page.getByRole('textbox', { name: 'Name A' }).focus();
    await page.evaluate(() => keyboard(460)); await page.waitForFunction(() => document.querySelector('[data-form=A] .customer-form-actions').dataset.keyboardOpen === 'true');
    await page.evaluate(() => { keyboard(430); changeView('other'); }); await frames(page);
    assert.equal(await footer(page).getAttribute('data-keyboard-open'), null);
    await page.evaluate(() => changeView('A')); await page.waitForFunction(() => document.querySelector('[data-form=A] .customer-form-actions').dataset.keyboardOpen === 'true');
    await page.evaluate(() => removeForms()); await page.evaluate(() => keyboard(926)); await navVisible(page);
    assert.equal(await page.locator('.customer-form-actions').count(), 0);
  } finally { await page.close(); }
});

test('One hidden form never clears another visible footer; pan offset is not added twice', async () => {
  const page = await browser.newPage({ viewport: { width: 428, height: 926 } });
  try {
    await page.goto(address); await page.evaluate(() => changeView('both')); await page.getByRole('textbox', { name: 'Name B' }).focus();
    await page.evaluate(() => keyboard(460, 1, 80)); await page.waitForFunction(() => Array.from(document.querySelectorAll('.customer-form-actions')).every(e => e.dataset.keyboardOpen === 'true'));
    await page.evaluate(() => changeView('B')); await frames(page);
    assert.equal(await footer(page, 'A').getAttribute('data-keyboard-open'), null);
    assert.equal(await footer(page, 'B').getAttribute('data-keyboard-open'), 'true');
    const bounds = await footer(page, 'B').boundingBox(); assert.ok(bounds.y + bounds.height <= 461, JSON.stringify(bounds));
  } finally { await page.close(); }
});

test('A resized native-style layout viewport and hardware accessory do not add a second navigation lift', async () => {
  const page = await browser.newPage({ viewport: { width: 428, height: 926 } });
  try {
    await page.goto(address); await page.getByRole('textbox', { name: 'Name A' }).focus();
    await page.evaluate(() => keyboard(882)); await page.waitForFunction(() => document.querySelector('[data-form=A] .customer-form-actions').dataset.keyboardOpen === 'true');
    const accessory = await footer(page).boundingBox(); assert.ok(accessory.y + accessory.height <= 883, JSON.stringify(accessory));
    const lift = await footer(page).evaluate(e => Number.parseFloat(getComputedStyle(e).bottom)); assert.ok(lift >= 0 && lift <= 44, `Unexpected extra lift ${lift}`);
    await page.setViewportSize({ width: 428, height: 460 }); await page.evaluate(() => keyboard(460)); await frames(page);
    assert.equal(await footer(page).evaluate(e => getComputedStyle(e).bottom), '0px');
    assert.equal(await footer(page).evaluate(e => e.style.getPropertyValue('--customer-keyboard-inset')), '0px');
  } finally { await page.close(); }
});

test('Missing visualViewport and pinch zoom do not create a form-owned keyboard inset', async () => {
  const page = await browser.newPage({ viewport: { width: 428, height: 926 } }); const errors = []; page.on('pageerror', e => errors.push(e.message));
  try {
    await page.goto(address); await page.getByRole('textbox', { name: 'Name A' }).focus(); await page.evaluate(() => keyboard(460, 1.5)); await frames(page);
    assert.notEqual(await footer(page).getAttribute('data-keyboard-open'), 'true');
    assert.equal(await footer(page).evaluate(e => e.style.getPropertyValue('--customer-keyboard-inset')), '0px');
    await page.addInitScript(() => Object.defineProperty(window, 'visualViewport', { configurable: true, get: () => undefined })); await page.reload();
    await page.getByRole('textbox', { name: 'Name A' }).focus(); await page.getByRole('link', { name: 'Cancel A' }).click(); await navVisible(page);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('Actual edit Customer form preserves every payload field, Save action and Cancel destination', async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } }); const errors = []; page.on('pageerror', e => errors.push(e.message));
  try {
    await page.goto(address + '/?real');
    assert.equal(await page.locator('input[name=name]').evaluate(e => getComputedStyle(e).fontSize), '16px');
    assert.equal(await page.locator('.customer-form-notes').evaluate(e => e.open), true);
    await page.screenshot({ path: evidence + '/actual-edit-form.png', fullPage: true });
    assert.equal(await page.getByRole('link', { name: 'Cancel', exact: true }).getAttribute('href'), '/customers/40000000-0000-4000-8000-000000000001');
    await page.locator('input[name=name]').fill('Edited QA draft'); await page.locator('textarea[name=internal_notes]').fill('Unsaved owner note');
    await page.getByRole('button', { name: 'Save Customer', exact: true }).click(); await page.waitForFunction(() => window.saved.length === 1);
    const data = await page.evaluate(() => window.saved[0]);
    for (const [name, value] of Object.entries({ customer_id: '40000000-0000-4000-8000-000000000001', name: 'Edited QA draft', phone: '2025550101', email: 'qa@example.invalid', notes: 'Original legacy', staff_notes: 'Original staff', internal_notes: 'Unsaved owner note', status: 'active' })) assert.equal(data[name], value, name);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('Actual create Customer form keeps identity selection inputs, one Save and the original Cancel route', async () => {
  const page = await browser.newPage({ viewport: { width: 320, height: 740 } }); const errors = []; page.on('pageerror', e => errors.push(e.message));
  try {
    await page.goto(address + '/?real&create');
    assert.equal(await page.locator('input[name=phone]').evaluate(e => getComputedStyle(e).fontSize), '16px');
    assert.equal(await page.locator('.customer-form-notes').evaluate(e => e.open), false);
    assert.equal(await page.getByRole('link', { name: 'Cancel', exact: true }).getAttribute('href'), '/customers');
    await page.locator('input[name=name]').fill('New QA draft'); await page.locator('input[name=phone]').fill('2025550102'); await page.locator('input[name=email]').fill('new@example.invalid');
    await page.evaluate(() => keyboard(400)); await frames(page);
    const actions = await page.locator('.customer-form-actions').boundingBox(); assert.ok(actions.y + actions.height <= 401, JSON.stringify(actions));
    await page.screenshot({ path: evidence + '/actual-create-overlay-keyboard.png' });
    await page.getByRole('button', { name: 'Save Customer', exact: true }).click(); await page.waitForFunction(() => window.saved.length === 1);
    const data = await page.evaluate(() => window.saved[0]);
    for (const [name, value] of Object.entries({ name: 'New QA draft', phone: '2025550102', email: 'new@example.invalid', existing_customer_id: '', create_separate: '' })) assert.equal(data[name], value, name);
    for (const name of ['notes', 'staff_notes', 'internal_notes']) assert.equal(data[name], '', name);
    assert.equal(Object.hasOwn(data, 'customer_id'), false); assert.equal(Object.hasOwn(data, 'status'), false);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

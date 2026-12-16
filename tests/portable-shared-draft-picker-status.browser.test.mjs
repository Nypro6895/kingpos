import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';

const stubs = {
  '@/components/workspace-language': 'export const WorkspaceText=({text})=>text;export const useWorkspaceTranslation=()=>text=>text;',
  '@/components/overlay-dismissal': 'export function useTransientOverlay(){}',
};
const built = await build({
  stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
    import React,{useState} from 'react';import {createRoot} from 'react-dom/client';
    import {SharedDraftPicker} from './app/pos/portable/shared-draft-picker';
    const time='2026-12-10T20:12:00Z';
    window.initialRows=[
      {id:'active',revision:3,state:'active',isCurrent:true,customerName:'Current Customer With A Very Long Name',label:'Services not selected',updatedAt:time},
      {id:'saved',revision:4,state:'saved',number:12,customerName:'Saved Customer',label:'LongService'.repeat(25),detail:'Estimated $65.00',updatedAt:time},
      {id:'legacy',revision:1,customerName:'Legacy Saved Customer',label:'Pedicure · Nene',updatedAt:time}
    ];window.fixtureRows=window.initialRows;window.opened=[];window.removed=[];
    function App(){const [rows,setRows]=useState(window.fixtureRows);window.setRows=next=>{window.fixtureRows=next;setRows(next)};
      return <SharedDraftPicker rows={rows} presentation={window.fixturePresentation} timezone='America/Chicago' load={async()=>window.fixtureRows}
        open={async row=>{window.opened.push(row.id);if(window.failOpen)throw Error('Fixture open rejected');return !window.cancelOpen}}
        remove={async row=>{window.removed.push({id:row.id,revision:row.revision});window.setRows(window.fixtureRows.filter(item=>item.id!==row.id));return true}}/>}
    createRoot(document.getElementById('root')).render(<App/>);
  ` },
  bundle: true, write: false, format: 'iife', jsx: 'automatic',
  plugins: [{ name: 'isolated-picker-status', setup(builder) {
    builder.onResolve({ filter: /.*/ }, args => args.path in stubs ? { path: args.path, namespace: 'stub' } : undefined);
    builder.onLoad({ filter: /.*/, namespace: 'stub' }, args => ({ contents: stubs[args.path], loader: 'jsx' }));
  } }],
});
const css = (await postcss([tailwind()]).process(await readFile('app/globals.css', 'utf8'), { from: resolve('app/globals.css') })).css;
const browserPath = process.env.TEST_BROWSER_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';

test('shared picker separates in-progress recovery from explicitly saved tickets and retains legacy saved rows', { timeout: 30000 }, async () => {
  const browser = await chromium.launch({ executablePath: browserPath, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.setContent('<main id="root" style="max-width:640px;margin:auto;padding:16px"></main>');
    await page.addStyleTag({ content: css });
    await page.addScriptTag({ content: built.outputFiles[0].text });
    const active = page.locator('[data-pos-shared-draft="active"]');
    const saved = page.locator('[data-pos-shared-draft="saved"]');
    await active.waitFor();
    assert.deepEqual(await page.locator('[data-pos-draft-group]').evaluateAll(elements => elements.map(element => element.dataset.posDraftGroup)), ['saved', 'active']);
    assert.equal(await page.locator('[data-pos-draft-group="saved"] [data-pos-shared-draft]').count(), 2, 'legacy state omission stays explicitly saved');
    assert.match(await saved.innerText(), /Saved\s+2:12 PM/);
    assert.match(await saved.innerText(), /Saved for later/);
    assert.match(await active.innerText(), /Synced\s+2:12 PM/);
    assert.match(await active.innerText(), /In progress/);
    assert.match(await active.innerText(), /Open on this device/);
    assert.doesNotMatch(await active.innerText(), /Saved/);
    await active.getByRole('button', { name: 'Open ticket', exact: true }).click();
    assert.deepEqual(await page.evaluate(() => window.opened), ['active']);
    await page.evaluate(() => { window.cancelOpen = true; });
    await active.getByRole('button', { name: 'Open ticket', exact: true }).click();
    assert.equal(await page.getByRole('alert').count(), 0, 'keeping the current ticket is not an open error');
    await page.evaluate(() => { window.cancelOpen = false; window.failOpen = true; });
    await active.getByRole('button', { name: 'Open ticket', exact: true }).click();
    await page.getByRole('alert').filter({ hasText: 'Fixture open rejected' }).waitFor();
    await page.evaluate(() => { window.failOpen = false; });
    await active.getByRole('button', { name: 'Open ticket', exact: true }).click();
    await active.getByLabel('More actions for Current Customer With A Very Long Name', { exact: true }).click();
    await page.getByRole('button', { name: 'Remove in-progress ticket', exact: true }).click();
    const confirmation = page.getByRole('alertdialog', { name: 'Remove in-progress ticket?', exact: true });
    await confirmation.waitFor();
    assert.deepEqual(await page.evaluate(() => window.removed), [], 'only confirmation may remove an active recovery');
    await confirmation.getByRole('button', { name: 'Keep ticket', exact: true }).click();
    await page.evaluate(() => window.setRows(window.initialRows.filter(row => row.id === 'active')));
    await page.getByRole('status').filter({ hasText: 'No tickets saved for later' }).waitFor();
    assert.equal(await page.locator('[data-pos-shared-draft]').count(), 1, 'an active recovery is available while saved count is zero');
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test('Portable saved rows keep operator details, recovery actions and one scope without developer hints', { timeout: 30000 }, async () => {
  const browser = await chromium.launch({ executablePath: browserPath, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.setContent('<main id="root" style="max-width:640px;margin:auto;padding:16px"></main>');
    await page.evaluate(() => { window.fixturePresentation = 'portable'; });
    await page.addStyleTag({ content: css });
    await page.addScriptTag({ content: built.outputFiles[0].text });
    const picker = page.locator('[data-pos-shared-draft-picker]');
    await picker.locator('[data-pos-shared-draft="active"]').waitFor();
    assert.equal(await picker.getByText('All POS devices', { exact: true }).count(), 1);
    assert.doesNotMatch(await picker.innerText(), /Saved for later|sync for recovery|Tickets · All devices|Synced/);
    assert.equal(await picker.getByText('Est. $65.00', { exact: true }).count(), 1);
    const active = picker.locator('[data-pos-shared-draft="active"]');
    assert.match(await active.innerText(), /Open here/);
    assert.match(await active.innerText(), /2:12 PM/);
    await active.getByRole('button', { name: 'Open', exact: true }).click();
    assert.deepEqual(await page.evaluate(() => window.opened), ['active']);
    await page.evaluate(() => { window.failOpen = true; });
    await active.getByRole('button', { name: 'Open', exact: true }).click();
    await picker.getByRole('alert').filter({ hasText: 'Fixture open rejected' }).waitFor();
    assert.equal(await picker.locator('[data-pos-shared-draft]').count(), 3, 'failed opening keeps all rows');
    await active.getByLabel('More actions for Current Customer With A Very Long Name', { exact: true }).click();
    await picker.getByRole('button', { name: 'Remove in-progress ticket', exact: true }).click();
    const confirmation = page.getByRole('alertdialog', { name: 'Remove in-progress ticket?', exact: true });
    await confirmation.waitFor();
    assert.deepEqual(await page.evaluate(() => window.removed), []);
    await confirmation.getByRole('button', { name: 'Keep ticket', exact: true }).click();
    await page.evaluate(() => window.setRows([{ id:'walkin', revision:1, label:'Manicure · Mia', detail:'Estimated $25.00', updatedAt:'2026-12-10T20:12:00Z' }]));
    await picker.getByText('Walk-in', { exact: true }).waitFor();
    assert.match(await picker.locator('[data-pos-shared-draft="walkin"]').innerText(), /Manicure · Mia/);
  } finally { await browser.close(); }
});

for (const presentation of ['default', 'portable']) test(`${presentation} saved and in-progress picker controls fit required portrait and landscape viewports with 44px targets`, { timeout: 60000 }, async () => {
  const browser = await chromium.launch({ executablePath: browserPath, headless: true });
  const output = resolve('artifacts/pos-ticket-save-flow-20261210/picker');
  await mkdir(output, { recursive: true });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.setContent('<main id="root" style="max-width:640px;margin:auto;padding:16px"></main>');
    await page.evaluate(value => { window.fixturePresentation = value; }, presentation);
    await page.addStyleTag({ content: css });
    await page.addScriptTag({ content: built.outputFiles[0].text });
    await page.locator('[data-pos-shared-draft="active"]').waitFor();
    const sizes = [[320,700],[700,320],[360,800],[800,360],[375,812],[812,375],[390,844],[844,390],[414,896],[896,414],[430,932],[932,430],[768,1024],[1024,768],[820,1180],[1180,820],[1024,1366],[1366,1024],[900,650],[1280,800],[1366,768],[1440,900],[1920,1080]];
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height });
      const geometry = await page.locator('[data-pos-shared-draft]').evaluateAll(rows => rows.flatMap(row => [...row.querySelectorAll('button,summary')].map(element => {
        const rect = element.getBoundingClientRect();
        return { text: element.textContent.trim(), x: rect.x, width: rect.width, height: rect.height };
      })));
      for (const box of geometry) {
        if (box.height === 0) continue;
        assert.ok(box.x >= -1 && box.x + box.width <= width + 1, `${width}x${height} control fits: ${JSON.stringify(box)}`);
        assert.ok(box.height >= 43.5, `${width}x${height} control is 44px: ${JSON.stringify(box)}`);
      }
      const overflow = await page.locator('[data-pos-shared-draft-picker]').evaluate(element => element.scrollWidth > element.clientWidth + 1);
      assert.equal(overflow, false, `${width}x${height} long labels must not cause horizontal scrolling`);
      if ([320,390,820,1440].includes(width)) await page.screenshot({ path: resolve(output, `picker-${presentation}-${width}x${height}.png`), fullPage: true });
    }
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

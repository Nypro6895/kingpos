import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { posLayoutBrowserServer, POS_LAYOUT_BASELINE } from './helpers/portable-pos-layout-browser.mjs';
import { launchPortableTestBrowser, portableTestBrowserEngine as engine } from './helpers/portable-test-browser.mjs';

const output = 'artifacts/portable-two-pane-live-parity-20261210';
fs.mkdirSync(output, { recursive: true });
const sourceRef = process.env.PORTABLE_PARITY_SOURCE_REF;
const manifestByPage = new WeakMap();
let serverPromise, browserPromise, baselinePromise;
const server = () => serverPromise ??= posLayoutBrowserServer({ sourceRef });
const baseline = () => baselinePromise ??= posLayoutBrowserServer({ sourceRef: POS_LAYOUT_BASELINE });
const browser = () => browserPromise ??= launchPortableTestBrowser();
after(async () => {
  if (browserPromise) await (await browserPromise).close();
  for (const pending of [serverPromise, baselinePromise]) if (pending) await (await pending).close();
});

async function withDesk(work, options = {}, host) {
  const fixture = host ?? await server();
  fs.writeFileSync(`${output}/${engine}-${fixture.manifest.baseline ? 'before' : 'current'}-compiled-source.json`, JSON.stringify(fixture.manifest, null, 2));
  fs.writeFileSync(`${output}/${engine}-compiled-${fixture.manifest.bundleSha256.slice(0, 12)}.json`, JSON.stringify(fixture.manifest, null, 2));
  const { viewport: requestedViewport = { width: 1184, height: 613 }, desktop = true, nativeIOS = false, customer = false, layout = 'two' } = options;
  const viewport = { width: requestedViewport.width, height: requestedViewport.height };
  const deviceKind = options.deviceKind ?? requestedViewport.deviceKind;
  const context = await (await browser()).newContext({ viewport, hasTouch: !desktop, serviceWorkers: 'block', timezoneId: 'America/Chicago', ...(!desktop ? { userAgent: `Mozilla/5.0 (${nativeIOS ? 'iPad' : deviceKind === 'phone' || !deviceKind && viewport.width < 768 ? 'iPhone' : 'iPad'}; CPU OS 17_7 like Mac OS X) AppleWebKit/605.1.15 Version/17.7 Mobile/15E148 Safari/604.1${nativeIOS ? ' ReylumiIOS/1.0.1' : ''}` } : {}) });
  const errors = [], external = [], responses = [];
  await context.addInitScript(({ options, customer, layout, desktop }) => {
    window.__layoutFixtureCustomer = customer;
    window.__layoutFixtureOptions = { productionShell: true, richCatalog: true, waitingCount: 2, sharedDrafts: true, sharedCount: 1, ...options };
    localStorage.setItem('reylumi:portable-pos-layout:v1', JSON.stringify({ layout, showCategories: true }));
    if (!desktop) Object.defineProperty(navigator, 'standalone', { value: true });
    if (desktop) window.kingposDesktop = { version: 1, storage: { get: key => localStorage.getItem(key), set: (key, value) => localStorage.setItem(key, value), remove: key => localStorage.removeItem(key) }, operations: { list: async () => [], checkpoint: async () => 0, save: async () => { throw Error('No native operations in parity fixture'); } }, updates: { state: async () => ({ phase: 'idle', currentVersion: 'fixture', version: '', message: '', scheduledAt: null }), now: async () => { throw Error('No update in parity fixture'); } }, display: { open: async () => {}, pair: async () => {}, close: async () => {} }, windowControls: { fullscreen: async () => false, menu() {}, action: async () => {}, onFullscreen: () => () => {} } };
  }, { options, customer, layout, desktop });
  await context.route('**/*', route => {
    const request = route.request();
    if (new URL(request.url()).origin === fixture.origin) return route.continue();
    if (request.resourceType() === 'image') return route.fulfill({ path: 'public/images/nail-defaults/nails-01.webp', contentType: 'image/webp' });
    external.push(request.url()); return route.abort('blockedbyclient');
  });
  const page = await context.newPage(); page.setDefaultTimeout(9000);
  manifestByPage.set(page, fixture.manifest);
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', response => responses.push(response));
  page.on('console', message => {
    if (message.type() !== 'error') return;
    const location = message.location().url;
    if (location === fixture.origin + '/api/pos/portable/draft' && message.text().includes('503')) return; // Deliberately pending local draft transport.
    errors.push(message.text());
  });
  page.on('dialog', dialog => { if (dialog.type() === 'beforeunload') void dialog.accept(); else { errors.push(dialog.message()); void dialog.dismiss(); } });
  try {
    await page.goto(fixture.origin + '/pos/portable');
    await page.locator('[data-pos-desk-root]').waitFor({ state: 'attached' });
    await page.waitForFunction(() => window.posLayoutFixture && document.querySelector('[data-pos-desk-root]'));
    await page.waitForFunction(() => /\([1-9]/.test(document.querySelector('[data-pos-saved-launcher]')?.getAttribute('aria-label') ?? '') || !window.posLayoutFixture.options.sharedDrafts || window.posLayoutFixture.options.waitForShared === false);
    if(layout==='two'&&!nativeIOS)await page.locator('[data-pos-gift-launcher] summary').waitFor({state:'attached'});
    await work(page, { responses });
    assert.deepEqual(errors, []); assert.deepEqual(external, []);
    assert.deepEqual(await page.evaluate(() => window.posLayoutFixture.forbidden), []);
  } catch (error) {
    await capture(page, `failure-${viewport.width}x${viewport.height}-${Date.now()}`, { error: error.message, options, geometry: await geometry(page) });
    throw error;
  } finally { await context.close(); }
}

async function geometry(page) {
  return page.evaluate(() => {
    const box = node => { if (!node) return null; const r = node.getBoundingClientRect(), s = getComputedStyle(node); return { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom, display: s.display, visibility: s.visibility, clientHeight: node.clientHeight, scrollHeight: node.scrollHeight, scrollTop: node.scrollTop, overflowY: s.overflowY, transform: s.transform, scale: s.getPropertyValue('--kiosk-auto-scale') }; };
    const q = selector => box(document.querySelector(selector));
    const target = document.querySelector('[data-pos-staff-turn-board] [data-pos-service-id="00000000-0000-4000-8000-000000000800"]');
    const ancestors = []; for (let node = target; node && ancestors.length < 10; node = node.parentElement) ancestors.push({ tag: node.tagName, classes: node.className, ...box(node) });
    const targetBox = box(target);
    const pointStack = targetBox ? document.elementsFromPoint(targetBox.x + targetBox.width / 2, targetBox.y + targetBox.height / 2).slice(0, 10).map(node => ({ tag: node.tagName, classes: node.className, text: node.textContent.slice(0, 50) })) : [];
    const footer = [...document.querySelectorAll('[data-pos-gift-launcher] summary,[data-pos-rewards-launcher] summary,[data-pos-compact-adjustments]>button')].map(node => ({ label: node.textContent, ...box(node) })).sort((a, b) => a.x - b.x);
    return { viewport: { width: innerWidth, height: innerHeight }, root: q('[data-pos-desk-root]'), waiting: q('[data-pos-waiting-launcher]'), saved: q('[data-pos-saved-launcher]'), savedText: document.querySelector('[data-pos-saved-launcher]')?.innerText, actions: q('[data-pos-checkout-actions]'), addons: q('.pos-catalog-addons'), header: q('[data-pos-ticket-shortcuts]'), board: q('[data-pos-staff-turn-board]'), clipAncestors: ancestors, pointStack, footer, footerGaps: footer.slice(1).map((item, i) => item.x - footer[i].right), mainTiles: [...document.querySelectorAll('[data-pos-staff-turn-board] .pos-catalog-scroll [data-pos-service-tile]')].filter(node => !node.closest('.pos-catalog-addons')).map(box), footerSaves: document.querySelectorAll('[data-pos-save-action-outlet] [data-pos-saved-save],[data-pos-checkout-footer] [data-pos-saved-save]').length, rewards: document.querySelectorAll('[data-pos-rewards-launcher]').length, images: [...document.querySelectorAll('[data-pos-staff-turn-board] [data-pos-service-tile] img')].map(node => ({ complete: node.complete, width: node.naturalWidth })), shell: { persistent: Boolean(document.querySelector('[data-pos-persistent-workspace]')), rapidHost: document.querySelector('[data-pos-rapid-host]')?.className, engine: document.querySelector('[data-pos-rapid-engine]')?.className }, overflow: document.documentElement.scrollWidth > innerWidth + 1 };
  });
}
async function capture(page, name, data) {
  fs.writeFileSync(`${output}/${engine}-${sourceRef ? 'before' : 'current'}-${name}.json`, JSON.stringify({ ...data, compiledSource: manifestByPage.get(page) }, null, 2));
  await page.screenshot({ path: `${output}/${engine}-${sourceRef ? 'before' : 'current'}-${name}.png` });
}
function headerAssertions(data) {
  assert(data.shell.persistent && data.shell.rapidHost && data.shell.engine, 'actual Portable page class bindings are mounted');
  assert.equal(data.overflow, false, 'document must not overflow horizontally');
  for (const key of ['waiting', 'saved']) assert(data[key] && data[key].width >= 43.9 && data[key].height >= 43.9, `${key} must retain a44px touch target`);
  assert.match(data.savedText, /Saved/, 'the visible Saved title cannot collapse to only a count');
  assert(Math.abs(data.waiting.y - data.saved.y) <= 2, 'Waiting and Saved stay in the same header row');
  assert.equal(data.footerSaves, 0, 'Two has no duplicate footer Save for later portal');
}
function footerAssertions(data) {
  assert(data.footer.length >= 3, 'Gift, Discount and Tip retain their existing controls');
  assert(data.footerGaps.every(gap => gap >= -0.1 && gap <= 16.1), `Workspace footer must be one left-aligned group: ${JSON.stringify(data.footerGaps)}`);
  assert(data.footer.every(item => item.height >= 43.9 && item.width >= 43.9));
}
async function selectParent(page) {
  const staff = page.locator('[data-pos-staff-grid]').getByRole('button', { name: /^Linh,/ });
  await staff.scrollIntoViewIfNeeded(); await staff.click();
  const service = page.locator('[data-pos-staff-turn-board] [data-pos-service-id="00000000-0000-4000-8000-000000000800"]');
  await service.scrollIntoViewIfNeeded(); await service.click();
  await page.locator('.pos-catalog-addons').waitFor();
}
async function revealAndHit(locator) {
  await locator.scrollIntoViewIfNeeded();
  const result = await locator.evaluate(node => {
    const r = node.getBoundingClientRect(), target = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return { width: r.width, height: r.height, x: r.x, y: r.y, hit: target === node || node.contains(target) };
  });
  assert(result.width >= 43.9 && result.height >= 43.9, JSON.stringify(result));
  assert.equal(result.hit, true, `Control is clipped/covered after scrolling: ${JSON.stringify(result)}`);
  return result;
}

test(`${engine} live parity 1184x613 covers real shell, shared Saved and sparse image add-ons`, { timeout: 60000 }, async () => {
  await withDesk(async page => {
    assert.equal(await page.locator('[data-pos-rewards-launcher]').count(), 0, 'a missing customer keeps Rewards hidden');
    await selectParent(page);
    await page.waitForFunction(() => [...document.querySelectorAll('[data-pos-staff-turn-board] [data-pos-service-tile] img')].every(image => image.complete && image.naturalWidth > 0));
    await page.waitForFunction(() => [...document.querySelectorAll('[data-pos-staff-turn-board] [data-pos-service-tile] img')].every(img => img.complete));
    const data = await geometry(page); await capture(page, '1184x613-shared-sparse', data);
    headerAssertions(data);
    footerAssertions(data);
    assert(data.images.length >= 4 && data.images.every(image => image.width > 0), 'configured service photos load');
    const last = Math.max(...data.mainTiles.map(tile => tile.bottom));
    assert(data.addons.y - last <= 32, 'sparse catalog must not insert a large empty flex area before add-ons');
    await page.locator('[data-pos-saved-launcher]').click();
    const saved = page.getByRole('dialog', { name: 'Saved tickets', exact: true }); await saved.waitFor();
    assert.equal(await saved.getByRole('button', { name: 'Save for later', exact: true }).count(), 1, 'same canonical save action is reachable once in Saved');
    await saved.getByRole('button', { name: 'Close', exact: true }).click();
    await page.locator('.pos-catalog-addons [data-pos-service-id="00000000-0000-4000-8000-000000000850"]').click();
    assert.equal(await page.locator('[data-pos-receipt-line]').count(), 2, 'canonical parent + add-on lines remain separate');
    assert.match(await page.locator('[data-pos-receipt-total]').innerText(), /45\.00/);
  }, { offlineDraftSyncEnabled: false, pairedWorkstation: true });
});

test(`${engine} live parity dense catalog keeps selected add-ons visible and scrollable`, { timeout: 60000 }, async () => {
  for (const viewport of [{ width: 1184, height: 613 }, { width: 820, height: 1180 }, { width: 1024, height: 768 }]) await withDesk(async page => {
    await selectParent(page); const data = await geometry(page); await capture(page, `dense-${viewport.width}x${viewport.height}`, data);
    headerAssertions(data);
    assert(data.mainTiles.length >= 80);
    assert(data.addons.height >= 60 && data.addons.bottom <= data.root.bottom + 1, 'dense main list cannot bury selected-parent add-ons outside the visible workspace');
    const option = page.locator('.pos-catalog-addons [data-pos-service-id="00000000-0000-4000-8000-000000000852"]');
    await option.scrollIntoViewIfNeeded(); await option.click();
    assert.equal(await page.locator('[data-pos-receipt-line]').count(), 2);
  }, { viewport, desktop: viewport.width === 1184, denseCatalog: true, offlineDraftSyncEnabled: true });
});

const phoneSizes = [[320, 568], [360, 800], [375, 812], [390, 844], [414, 896], [430, 932]];
const tabletSizes = [[768, 1024], [820, 1180], [1024, 1366]];
const cases = [...phoneSizes.flatMap(([width, height]) => [{ width, height, deviceKind: 'phone' }, { width: height, height: width, deviceKind: 'phone' }]), ...tabletSizes.flatMap(([width, height]) => [{ width, height, deviceKind: 'tablet' }, { width: height, height: width, deviceKind: 'tablet' }]), ...[[800, 480], [800, 481]].map(([width, height]) => ({ width, height, deviceKind: 'phone' })), ...[[1184, 613], [900, 650], [1280, 720], [1366, 768], [1440, 900], [1920, 1080]].map(([width, height]) => ({ width, height, deviceKind: 'desktop' }))];
test(`${engine} live parity viewport matrix keeps Two shortcuts and critical controls reachable`, { timeout: 180000 }, async () => {
  const records = [];
  const selectedCases = process.env.PORTABLE_PARITY_VIEWPORT ? cases.filter(viewport => `${viewport.width}x${viewport.height}` === process.env.PORTABLE_PARITY_VIEWPORT) : cases;
  assert(selectedCases.length > 0, 'Requested viewport is outside the registered matrix');
  for (const viewport of selectedCases) await withDesk(async page => {
    const data = await geometry(page); records.push(data); await capture(page, `matrix-${viewport.width}x${viewport.height}`, data); headerAssertions(data);
    footerAssertions(data);
    await selectParent(page);
    await page.waitForFunction(() => [...document.querySelectorAll('[data-pos-staff-turn-board] [data-pos-service-tile] img')].every(image => image.complete && image.naturalWidth > 0));
    assert((await geometry(page)).images.length >= 4,'configured main-service images remain present at every size');
    const addon = page.locator('.pos-catalog-addons [data-pos-service-id="00000000-0000-4000-8000-000000000852"]');
    data.revealedAddon = await revealAndHit(addon); await addon.click();
    for (const label of ['Reset', 'Submit']) {
      const button = page.locator('[data-pos-checkout-actions]').getByRole('button', { name: label, exact: true });
      data[label] = await revealAndHit(button);
    }
    data.afterScroll = await geometry(page); await capture(page, `matrix-reached-${viewport.width}x${viewport.height}`, data);
    assert.equal(await page.locator('[data-pos-rewards-launcher]').count(), 0);
  }, { viewport, desktop: viewport.deviceKind === 'desktop', offlineDraftSyncEnabled: false, pairedWorkstation: true });
  fs.writeFileSync(`${output}/${engine}-viewport-matrix.json`, JSON.stringify({ passed: true, cases: records, limits: 'Browser viewport cases. 900x650 is a viewport, not proof of actual Electron outer/content bounds.' }, null, 2));
});

test(`${engine} live parity outbox/shared/paired paths preserve Saved counts and migration handlers`, { timeout: 120000 }, async () => {
  for (const options of [{ offlineDraftSyncEnabled: false, sharedDrafts: true, pairedWorkstation: false }, { offlineDraftSyncEnabled: true, sharedDrafts: true, pairedWorkstation: true }, { offlineDraftSyncEnabled: true, sharedDrafts: false }, { offlineDraftSyncEnabled: false, pairedWorkstation: true, sharedDrafts: false }]) await withDesk(async page => {
    await selectParent(page); headerAssertions(await geometry(page));
    await page.locator('[data-pos-saved-launcher]').click(); const saved = page.getByRole('dialog', { name: 'Saved tickets', exact: true }); await saved.waitFor();
    await saved.getByRole('button', { name: 'Save for later', exact: true }).click();
    await page.waitForFunction(() => document.querySelectorAll('[data-pos-receipt-line]').length === 0);
    assert.match(await page.locator('[data-pos-saved-launcher]').getAttribute('aria-label'), /[1-9]/);
  }, options);
  await withDesk(async page => {
    await page.locator('[data-pos-saved-launcher]').click();
    await page.waitForFunction(() => window.posLayoutFixture.actions.some(action => action.name === 'fixture.shared.save' && action.input.id === '00000000-0000-4000-8000-000000003100'));
    const calls = await page.evaluate(() => window.posLayoutFixture.actions.filter(action => action.name === 'fixture.shared.save'));
    assert.equal(calls.length, 1, 'the actual migration handler imports the legacy local ID once');
    assert.equal(calls[0].input.expectedRevision, 0); assert.equal(calls[0].input.state, 'saved');
  }, { legacySaved: true, offlineDraftSyncEnabled: false });
});

test(`${engine} Two Saved restores the same shared ID and rechecks the latest revision`, {timeout:45000}, async()=>{
  await withDesk(async page=>{
    await selectParent(page);await page.locator('[data-pos-saved-launcher]').click();
    let drawer=page.getByRole('dialog',{name:'Saved tickets',exact:true});
    await drawer.getByRole('button',{name:'Save for later',exact:true}).click();
    await page.waitForFunction(()=>document.querySelectorAll('[data-pos-receipt-line]').length===0);
    const saved=await page.evaluate(()=>window.posLayoutFixture.actions.filter(action=>action.name==='fixture.shared.save'&&action.input.state==='saved').at(-1).input);
    assert.equal(saved.expectedRevision,0);
    drawer=page.getByRole('dialog',{name:'Saved tickets',exact:true});await drawer.waitFor();
    await drawer.getByRole('button',{name:'Refresh',exact:true}).click();
    const row=drawer.locator(`[data-pos-shared-draft="${saved.id}"]`);await row.waitFor();
    // Simulate another register changing only the in-memory transport record
    // after the drawer rendered. Actual open must fetch and use its revision.
    await page.evaluate(id=>{const row=window.posLayoutFixture.sharedRows.find(item=>item.id===id);row.revision=2;row.payload.lines[0].amount=55;row.payload.lines[0].amount_input='55';row.payload.lines[0].amount_parts=[55];},saved.id);
    await row.getByRole('button',{name:'Open ticket',exact:true}).click();
    await drawer.waitFor({state:'hidden'});
    assert.equal(await page.locator('[data-pos-receipt-line]').count(),1);
    assert.match(await page.locator('[data-pos-receipt-total]').innerText(),/55\.00/);
    assert.equal(await page.evaluate(()=>window.posLayoutFixture.actions.filter(action=>action.name==='fixture.shared.save').length),1,'opening a saved ticket is read-only');
    await page.locator('[data-pos-saved-launcher]').click();
    await drawer.getByRole('button',{name:'Save for later',exact:true}).click();
    await page.waitForFunction(()=>document.querySelectorAll('[data-pos-receipt-line]').length===0);
    const opened=await page.evaluate(()=>window.posLayoutFixture.actions.filter(action=>action.name==='fixture.shared.save').at(-1).input);
    assert.equal(opened.id,saved.id);assert.equal(opened.expectedRevision,2);assert.equal(opened.state,'saved');
    await capture(page,'shared-saved-restored-latest-revision',{saved,opened,geometry:await geometry(page)});
  });
});

test(`${engine} Current rich production shell preserves the explicit-Save base and native stale Two stays Rapid`, { timeout: 120000 }, async () => {
  const business=async page=>{const raw=await page.evaluate(()=>Object.entries(localStorage).find(([key,value])=>{if(!key.startsWith('kingpos:portable-draft:v1:'))return false;try{return Boolean(JSON.parse(value)?.recovery)}catch{return false}})?.[1]);const state=JSON.parse(raw).recovery;return{lines:state.lines.map(line=>({staff:line.staff_id,service:line.service_id,amount:line.amount,input:line.amount_input,parts:line.amount_parts})),tip:state.draft.tipInput,discount:state.draft.discountInput,total:await page.locator('[data-pos-receipt-total]').innerText()};};
  for (const viewport of [{ width: 1184, height: 613 }, { width: 768, height: 1024 }]) {
    let original;
    await withDesk(async page => { await selectParent(page); original = await business(page); }, { viewport, layout: 'current' }, await baseline());
    await withDesk(async page => { await selectParent(page); const actual=await business(page);assert.deepEqual(actual,original,'Current service-selection callbacks and stored draft amounts retain the frozen business behavior');const panel=page.locator('[data-pos-amount-scroll]');await panel.evaluate(node=>{node.scrollTop=999});assert.equal(await panel.evaluate(node=>node.scrollTop),0,'keypad has no scroll position'); }, { viewport, layout: 'current' });
  }
  await withDesk(async page => {
    assert.equal(await page.locator('[data-pos-desk-root]').getAttribute('data-pos-layout'), 'current');
    assert.equal(await page.locator('[data-pos-rapid-mobile-bridge]').getByRole('button', { name: /^Current ticket total/ }).isVisible(), true, 'native stale Two preference must preserve the reachable Current Rapid receipt action');
  }, { viewport: { width: 390, height: 844 }, desktop: false, nativeIOS: true });
});

for (const layout of ['current','two']) test(`${engine} ${layout} explicit Save-and-open keeps active recovery distinct and survives rejection then one acknowledged retry`, {timeout:60000}, async()=>{
 await withDesk(async page=>{
  await selectParent(page);
  const launcher=page.locator('[data-pos-saved-launcher]');
  await page.waitForFunction(()=>/Saved tickets \(0\).*1 in progress/.test(document.querySelector('[data-pos-saved-launcher]')?.getAttribute('aria-label')??''));
  const originalTotal=await page.locator('[data-pos-receipt-total]').innerText();
  async function openOther(){await launcher.click();const drawer=page.getByRole('dialog',{name:'Saved tickets',exact:true});await drawer.locator('[data-pos-draft-group="active"]').waitFor();assert.equal(await drawer.locator('[data-pos-draft-group="saved"]').count(),0);await drawer.locator('[data-pos-shared-draft="00000000-0000-4000-8000-000000002700"]').getByRole('button',{name:'Open ticket',exact:true}).click();await page.getByRole('alertdialog',{name:'Save current ticket before opening another?',exact:true}).waitFor();return drawer;}
  let drawer=await openOther();
  await page.getByRole('button',{name:'Keep editing',exact:true}).click();await drawer.waitFor({state:'hidden'});
  assert.equal(await page.locator('[data-pos-receipt-total]').innerText(),originalTotal);
  assert.equal(await page.evaluate(()=>window.posLayoutFixture.actions.filter(a=>a.name==='fixture.shared.save'&&a.input.state==='saved').length),0,'cancellation does not promote an active recovery or save current work');
  drawer=await openOther();await page.evaluate(()=>window.posLayoutFixture.options.sharedSaveError=true);
  await page.getByRole('button',{name:'Save and open',exact:true}).click();
  const alert=page.getByRole('alert').filter({hasText:'Unable to save shared ticket'});await alert.waitFor();
  assert.equal(await alert.evaluate(el=>{const r=el.getBoundingClientRect(),top=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return !!top&&(el===top||el.contains(top));}),true,'save rejection must be readable above any open drawer');
  assert.equal(await page.locator('[data-pos-receipt-total]').innerText(),originalTotal);
  assert.equal(await page.evaluate(()=>window.posLayoutFixture.sharedRows.filter(r=>r.state==='saved').length),0);
  await page.evaluate(()=>{window.posLayoutFixture.options.sharedSaveError=false;window.posLayoutFixture.options.sharedSavePending=true;});
  if(!await drawer.isVisible())await launcher.click();
  await drawer.locator('[data-pos-shared-draft="00000000-0000-4000-8000-000000002700"]').getByRole('button',{name:'Open ticket',exact:true}).click();
  const confirm=page.getByRole('button',{name:'Save and open',exact:true});await confirm.evaluate(el=>{el.click();el.click();});
  await page.waitForFunction(()=>window.posLayoutFixture.actions.filter(a=>a.name==='fixture.shared.save'&&a.input.state==='saved').length===2);
  assert.equal(await page.locator('[data-pos-receipt-total]').innerText(),originalTotal,'no clear before acknowledgement');
  await page.evaluate(()=>{window.posLayoutFixture.options.sharedSavePending=false;window.posLayoutFixture.releaseShared();});
  await drawer.waitFor({state:'hidden'});assert.match(await page.locator('[data-pos-receipt-total]').innerText(),/40\.00/);
  const calls=await page.evaluate(()=>window.posLayoutFixture.actions.filter(a=>a.name==='fixture.shared.save'&&a.input.state==='saved').map(a=>a.input));
  assert.equal(calls.length,2);assert.equal(calls[0].id,calls[1].id,'failed save and retry retain one attempt identity');assert.equal(calls[1].expectedRevision,0);
  assert.equal(await page.evaluate(()=>window.posLayoutFixture.sharedRows.filter(r=>r.state==='saved').length),1,'exactly one acknowledged saved draft');
  assert.equal(await page.evaluate(()=>window.posLayoutFixture.sharedRows.find(r=>r.id==='00000000-0000-4000-8000-000000002700').state),'active','opening is read-only, not promotion to saved');
 },{layout,sharedActiveCount:1,sharedCount:1,waitForShared:false,offlineDraftSyncEnabled:false,pairedWorkstation:true});
});

test(`${engine} Two Saved drawer keeps loading empty error long-label and disabled states reachable`, { timeout: 90000 }, async () => {
  for (const state of ['empty', 'loading', 'error', 'long']) await withDesk(async page => {
    await page.locator('[data-pos-saved-launcher]').click();
    const drawer = page.getByRole('dialog', { name: 'Saved tickets', exact: true }); await drawer.waitFor();
    if (state === 'empty') await drawer.getByText('No saved tickets', { exact: true }).waitFor();
    if (state === 'loading') {
      await drawer.getByText('Loading saved tickets…', { exact: true }).waitFor();
      await page.evaluate(() => { window.posLayoutFixture.options.sharedListState = 'ready'; window.posLayoutFixture.releaseShared(); });
      await drawer.getByText('No saved tickets', { exact: true }).waitFor();
    }
    if (state === 'error') await drawer.getByText('Fixture shared list unavailable', { exact: true }).first().waitFor();
    assert.equal(await drawer.evaluate(node => node.scrollWidth > node.clientWidth + 1), false, `drawer horizontal overflow in ${state}`);
    assert.equal(await drawer.getByRole('button', { name: 'Close', exact: true }).isVisible(), true);
    await capture(page, `saved-state-${state}`, { state, drawer: await drawer.boundingBox(), geometry: await geometry(page) });
    await drawer.getByRole('button', { name: 'Close', exact: true }).click();
  }, { viewport: { width: 375, height: 812 }, desktop: false, sharedCount: state === 'long' ? 1 : 0, longLabels: state === 'long', sharedListState: state, waitForShared: false });
  await withDesk(async page => {
    await selectParent(page); await page.locator('[data-pos-saved-launcher]').click();
    const drawer = page.getByRole('dialog', { name: 'Saved tickets', exact: true });
    await drawer.getByRole('button', { name: 'Save for later', exact: true }).click();
    await page.waitForFunction(() => window.posLayoutFixture.actions.some(action => action.name === 'fixture.shared.save' && action.input.state === 'saved'));
    await page.getByRole('dialog', { name: 'Saving and opening ticket', exact: true }).waitFor();
    assert.equal(await page.locator('[data-pos-saved-launcher]').isDisabled(), true);
    assert.equal(await page.locator('[data-pos-receipt-line]').count(), 1, 'pending save does not clear the draft before acknowledgement');
    await page.evaluate(() => { window.posLayoutFixture.options.sharedSavePending = false; window.posLayoutFixture.releaseShared(); });
    await page.waitForFunction(() => document.querySelectorAll('[data-pos-receipt-line]').length === 0);
  }, { sharedSavePending: true });
});

test(`${engine} Rewards visibility follows the actual selected-customer and disabled-plugin rules`, { timeout: 30000 }, async () => {
  await withDesk(async page => {
    await page.locator('[data-pos-rewards-launcher]').waitFor();
    footerAssertions(await geometry(page));
  }, { customer: true });
  const disabled = await posLayoutBrowserServer({ rewardsEnabled: false });
  try {
    await withDesk(async (page, { responses }) => {
      const response = responses.find(item => new URL(item.url()).pathname === '/api/rewards') ?? await page.waitForResponse(item => new URL(item.url()).pathname === '/api/rewards');
      await response.finished(); await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.equal(await page.locator('[data-pos-rewards-launcher]').count(), 0);
    }, { customer: true }, disabled);
  } finally { await disabled.close(); }
});

test(`${engine} Two Gift and Rewards popovers fit narrow and short-landscape viewports`, { timeout: 60000 }, async () => {
  for (const viewport of [{width:320,height:568}, {width:568,height:320}, {width:800,height:360}, {width:844,height:390}, {width:896,height:414}, {width:932,height:430}]) await withDesk(async page => {
    await page.locator('[data-pos-rewards-launcher]').waitFor();
    await selectParent(page);
    const records = [];
    for (const selector of ['[data-pos-gift-launcher]', '[data-pos-rewards-launcher]']) {
      const launcher = page.locator(selector + ' summary');
      await revealAndHit(launcher); await launcher.click();
      const popup = page.locator(selector + ' details[open] > div');
      await popup.waitFor({state:'visible'});
      const bounds = await popup.evaluate(node => {const r=node.getBoundingClientRect();return{x:r.x,y:r.y,right:r.right,bottom:r.bottom,width:r.width,height:r.height,viewport:{width:innerWidth,height:innerHeight},overflow:getComputedStyle(node).overflowY,scrollHeight:node.scrollHeight,clientHeight:node.clientHeight};});
      records.push({selector,bounds});
      await capture(page, `popover-${selector.includes('gift')?'gift':'rewards'}-${viewport.width}x${viewport.height}`, {records,geometry:await geometry(page)});
      assert(bounds.x >= -0.1 && bounds.y >= -0.1 && bounds.right <= viewport.width+0.1 && bounds.bottom <= viewport.height+0.1, JSON.stringify(bounds));
      const buttons=popup.getByRole('button');
      for(let index=0;index<await buttons.count();index++) {
        const button=buttons.nth(index); if(await button.isDisabled())continue;
        await button.scrollIntoViewIfNeeded();
        assert(await button.evaluate(node=>{const r=node.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return node===hit||node.contains(hit);}), 'popover actions remain reachable without forcing a click');
      }
      await launcher.click();
    }
  }, {viewport,desktop:false,deviceKind:'phone',customer:true});
});

test(`${engine} many long staff names keep selection and Device settings reachable`, { timeout: 45000 }, async () => {
  for(const viewport of [{width:320,height:568},{width:900,height:650},{width:1184,height:613}])await withDesk(async page=>{
    const members=page.locator('[data-pos-staff-grid] button');assert.equal(await members.count(),36);
    const last=members.last();await revealAndHit(last);await last.click();
    assert.match(await last.getAttribute('aria-label'),/Specialist 30/);
    const settings=page.getByRole('button',{name:'Device settings',exact:true});
    await revealAndHit(settings);
    const header=await page.locator('[data-pos-workspace-shell]').evaluate(node=>{
      const visible=[...node.querySelectorAll('a,button,summary')].filter(item=>{const r=item.getBoundingClientRect();return r.width>0&&r.height>0&&!item.closest('details:not([open])>div');});
      const settings=visible.find(item=>item.getAttribute('aria-label')==='Device settings'),r=settings.getBoundingClientRect();
      return{settings:{x:r.x,y:r.y,width:r.width,height:r.height},overlaps:visible.filter(item=>item!==settings&&!item.contains(settings)&&!settings.contains(item)).filter(item=>{const b=item.getBoundingClientRect();return Math.min(r.right,b.right)-Math.max(r.left,b.left)>.1&&Math.min(r.bottom,b.bottom)-Math.max(r.top,b.top)>.1;}).map(item=>({text:item.textContent,label:item.getAttribute('aria-label')}))};
    });
    assert.deepEqual(header.overlaps,[],'Settings expansion must not cover another header tab or Tools action');
    await settings.click();
    await page.getByRole('dialog',{name:'Device settings',exact:true}).waitFor();
    await capture(page,`long-staff-settings-${viewport.width}x${viewport.height}`,{header,geometry:await geometry(page)});
    await page.getByRole('button',{name:'Close settings',exact:true}).click();
  },{viewport,desktop:viewport.width>900,manyStaff:true});
});

test(`${engine} narrow Current modal closes across a real storage-event switch to Two and back`, { timeout: 45000 }, async () => {
  await withDesk(async page => {
    const rapid = page.locator('[data-pos-rapid-mobile-bridge]');
    await rapid.getByRole('button', { name: /^Current ticket total/ }).click();
    await rapid.getByRole('dialog').waitFor();
    const writer = await page.context().newPage();
    try {
      await writer.goto(new URL('/api/pos/workstation', page.url()).href);
      await writer.evaluate(() => localStorage.setItem('reylumi:portable-pos-layout:v1', JSON.stringify({ layout: 'two', showCategories: true })));
      await page.waitForFunction(() => document.querySelector('[data-pos-desk-root]')?.dataset.posLayout === 'two');
      assert.equal(await page.locator('[data-pos-rapid-mobile-bridge] [role=dialog]').count(), 0);
      await writer.evaluate(() => localStorage.setItem('reylumi:portable-pos-layout:v1', JSON.stringify({ layout: 'current', showCategories: true })));
      await page.waitForFunction(() => document.querySelector('[data-pos-desk-root]')?.dataset.posLayout === 'current');
      await rapid.getByRole('button', { name: /^Current ticket total/ }).waitFor();
      assert.equal(await rapid.getByRole('dialog').count(), 0, 'the previously hidden modal must not reopen');
      await capture(page, 'narrow-storage-modal-current-restored', await geometry(page));
    } finally { await writer.close(); }
  }, { viewport: { width: 390, height: 844 }, desktop: false, layout: 'current' });
});

// Root runs this after the exact-source production build. This inspects actual
// Next CSS resources/order rather than calling esbuild output a Next build.
test(`${engine} actual Next production Portable CSS cascade matches the rich page fixture`, { skip: !process.env.PORTABLE_NEXT_BUILD_DIR, timeout: 60000 }, async () => {
  const buildDir = process.env.PORTABLE_NEXT_BUILD_DIR;
  const file = path.join(buildDir, 'server/app/(app)/pos/portable/page_client-reference-manifest.js');
  const vm = await import('node:vm'), sandbox = { globalThis: {} };
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), sandbox, { timeout: 1000 });
  const manifest = Object.values(sandbox.globalThis.__RSC_MANIFEST)[0];
  const ends = ['/app/layout', '/app/(app)/layout', '/app/(app)/pos/portable/layout', '/app/(app)/pos/portable/page'];
  const resources = [...new Set(ends.flatMap(ending => Object.entries(manifest.entryCSSFiles).filter(([key]) => key.replaceAll('\\', '/').endsWith(ending)).flatMap(([, values]) => values.map(row => row.path))))];
  assert(resources.length >= 2);
  const rows = resources.map(relative => { const bytes = fs.readFileSync(path.join(buildDir, relative)); return { path: relative, sha256: crypto.createHash('sha256').update(bytes).digest('hex'), css: bytes.toString() }; });
  const buildFingerprint=crypto.createHash('sha256').update(JSON.stringify(rows.map(({path,sha256})=>({path,sha256})))).digest('hex');
  fs.writeFileSync(`${output}/${engine}-next-css-input-${buildFingerprint.slice(0,12)}.json`,JSON.stringify({capturedAt:new Date().toISOString(),buildDir,manifestSha256:crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'),buildFingerprint,resources:rows.map(row=>({path:row.path,sha256:row.sha256}))},null,2));
  assert(rows.some(row => row.css.includes('data-pos-layout')));
  assert(rows.some(row => row.css.includes('rapidHost')));
  const css = rows.map(row => row.css).join('\n');
  const productionClasses = [...new Set([...css.matchAll(/\.([A-Za-z_][A-Za-z0-9_-]*)/g)].map(match => match[1]))];
  const records = [];
  const viewports = process.env.PORTABLE_NEXT_CSS_SMOKE ? [{ width: 1184, height: 613 }] : [{ width: 1184, height: 613 }, { width: 320, height: 568 }];
  for (const viewport of viewports) await withDesk(async page => {
    await selectParent(page);
    await page.route('**/_next/static/media/**', route => {
      const relative = new URL(route.request().url()).pathname.split('/_next/')[1];
      const asset = path.resolve(buildDir, relative);
      assert(asset.startsWith(path.resolve(buildDir) + path.sep));
      return route.fulfill({ path: asset });
    });
    const mapping = await page.evaluate(classes => {
      const normalize = value => value.replace(/[^a-z0-9]/gi, '').toLowerCase();
      const result = {};
      for (const node of document.querySelectorAll('[class]')) for (const value of node.classList) {
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(value) || !value.includes('_')) continue;
        const at = value.lastIndexOf('_'), prefix = normalize(value.slice(0, at)), local = value.slice(at + 1), marker = '_' + local + '__';
        const matching = classes.filter(candidate => candidate.includes(marker) && normalize(candidate.slice(0, candidate.indexOf(marker))) === prefix);
        if (matching.length === 1) result[value] = matching[0];
        else if (matching.length > 1) throw Error('Ambiguous actual Next CSS-module binding: ' + value);
      }
      return result;
    }, productionClasses);
    const pageClasses = await page.evaluate(() => window.posLayoutFixture.productionPageClasses);
    for (const value of [pageClasses.rapidHost, pageClasses.engine]) assert(mapping[value], `Actual Next module binding missing: ${value}`);
    await page.locator('link[href="/fixture.css"]').evaluate(node => node.remove());
    await page.addStyleTag({ content: css });
    await page.evaluate(mapping => {
      for (const node of document.querySelectorAll('[class]')) for (const value of [...node.classList]) if (mapping[value]) node.classList.add(mapping[value]);
      const visit = rules => { for (const rule of rules) { if (rule.cssRules) visit(rule.cssRules); if (rule.style && (rule.style.getPropertyValue('--font-geist-sans') || rule.style.getPropertyValue('--font-geist-mono'))) for (const match of rule.selectorText?.matchAll(/\.([A-Za-z_][A-Za-z0-9_-]*)/g) ?? []) document.body.classList.add(match[1]); } };
      for (const sheet of document.styleSheets) visit(sheet.cssRules);
    }, mapping);
    await page.evaluate(() => document.fonts.ready);
    const data = await geometry(page); headerAssertions(data); footerAssertions(data);
    const addon = page.locator('.pos-catalog-addons [data-pos-service-id="00000000-0000-4000-8000-000000000852"]');
    data.addonHit = await revealAndHit(addon);
    records.push({ viewport, mapping, data }); await capture(page, `actual-next-css-${viewport.width}x${viewport.height}`, data);
  }, { viewport, desktop: viewport.width > 900 });
  fs.writeFileSync(`${output}/${engine}-next-production-css-order.json`, JSON.stringify({ passed: true, resources: rows.map(({ css, ...row }) => ({ ...row, twoPaneOffset: css.indexOf('data-pos-layout'), rapidHostOffset: css.indexOf('rapidHost') })), records, smokeOnly: Boolean(process.env.PORTABLE_NEXT_CSS_SMOKE), boundary: 'Actual built Portable CSS chunks in ancestor/page order applied to real React fixture with exact unique Next CSS-module class mappings and built fonts. No full Next/auth or dynamic route acceptance claimed.' }, null, 2));
});

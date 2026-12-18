// Verify the real local application with the owning task's disposable backend.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const source = process.cwd();
const server = JSON.parse(fs.readFileSync(path.join(source, 'artifacts/booking-inline-privacy-20261215/preview-server.json'), 'utf8'));
assert.equal(server.source, source, 'Only test the server belonging to this source');
assert.equal(server.productionCredentialsLoaded, false);
assert.equal(server.dispatchDisabled, true);
const ids = await fetch(server.isolatedSupabase + '/qa-meta').then(response => response.json());
assert.equal(ids.source, source);
const output = path.join(source, 'artifacts/booking-details-compact');
fs.mkdirSync(output, { recursive: true });
const result = { source, scope: 'Actual Next app and disposable synthetic backend; no provider delivery', sizes: [], actions: [], pageErrors: [], consoleErrors: [], limits: ['No physical iOS, Safari, real keyboard or installed Windows acceptance'] };
const save = () => fs.writeFileSync(path.join(output, 'source-ui-results.json'), JSON.stringify(result, null, 2));
const sizes = [
  ...[[320,568],[360,640],[375,667],[390,844],[414,896],[430,932]].flatMap(([width,height]) => [{width,height},{width:height,height:width}]),
  ...[[768,1024],[820,1180],[1024,1366]].flatMap(([width,height]) => [{width,height},{width:height,height:width}]),
  ...[1280,1366,1440,1920].map(width => ({width,height:960})), {width:900,height:600}, {width:900,height:650},
];
const browser = await chromium.launch({ executablePath: process.env.TEST_BROWSER_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const context = await browser.newContext({ viewport: {width:390,height:844}, hasTouch:true });
await context.route('**/*', route => ['127.0.0.1','localhost'].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort('blockedbyclient'));
const page = await context.newPage();
page.setDefaultTimeout(45000);
page.on('pageerror', error => result.pageErrors.push(error.message));
page.on('console', message => { if (message.type() === 'error') result.consoleErrors.push(message.text()); });
const paint = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
const box = locator => locator.evaluate(element => { const r=element.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height}; });
try {
  await page.goto(server.ownerLoginUrl, {waitUntil:'domcontentloaded',timeout:180000});
  await page.goto(server.base + '/bookings?date=' + ids.nextDate, {waitUntil:'domcontentloaded',timeout:180000});
  const row = page.locator(`.owner-agenda-item[data-booking-id="${ids.bookings.future}"]`);
  await row.waitFor({timeout:120000});
  await row.locator('summary.owner-agenda-row').click();
  const details = row.locator('.owner-appointment-details');
  await details.waitFor();
  assert.equal(await details.getByRole('button',{name:'Book again',exact:true}).count(),1);
  assert.equal(await details.getByRole('link').filter({hasText:ids.privateEmail}).count(),1,'Saved email remains available');
  assert.equal(await details.locator(`a[href="tel:${ids.privatePhone}"]`).count(),1,'Saved phone remains directly callable');
  for (const label of ['Visit history','Send booking link','Appointment history']) assert.equal(await details.getByText(label,{exact:true}).count(),0,'Secondary action moved out of details: '+label);
  const dots = row.locator('[data-appointment-row-menu]>button');
  for (const size of sizes) {
    await page.setViewportSize(size); await paint();
    await details.scrollIntoViewIfNeeded();
    const detailBox = await box(details);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1),false,'No page overflow '+JSON.stringify(size));
    const controls = await details.locator('a,button').evaluateAll(elements => elements.filter(el=>el.getClientRects().length).map(el=>({label:el.textContent.trim(),width:el.getBoundingClientRect().width,height:el.getBoundingClientRect().height})));
    assert.ok(controls.every(control=>control.width>=44&&control.height>=44),'44px detail controls '+JSON.stringify({size,controls}));
    const lines = await details.locator('.owner-appointment-lines>div').evaluateAll(elements=>elements.map(el=>{const name=el.querySelector('dt').getBoundingClientRect(),price=el.querySelector('dd').getBoundingClientRect();return{nameRight:name.right,priceLeft:price.left,right:price.right};}));
    assert.ok(lines.every(line=>line.nameRight<=line.priceLeft&&line.right<=detailBox.right+1),'Separate service/staff and price columns');
    await dots.scrollIntoViewIfNeeded();await dots.click();
    const menu=page.locator('[data-compact-filter-panel]:visible').last();await menu.waitFor();await paint();
    await menu.getByRole('button',{name:'Visit history',exact:true}).waitFor();
    assert.equal(await menu.getByRole('button',{name:'Send booking link',exact:true}).count(),1);
    const menuBox=await box(menu);
    assert.ok(menuBox.left>=0&&menuBox.right<=size.width+1&&menuBox.top>=0&&menuBox.bottom<=size.height+1,'Menu contained in viewport '+JSON.stringify({size,menuBox}));
    const targets=await menu.locator('button').evaluateAll(elements=>elements.filter(el=>el.getClientRects().length).map(el=>({width:el.getBoundingClientRect().width,height:el.getBoundingClientRect().height})));
    assert.ok(targets.every(target=>target.width>=44&&target.height>=44),'44px menu controls');
    await page.keyboard.press('Escape');
    if ([320,390,820,1440].includes(size.width)) await page.screenshot({path:path.join(output,`details-${size.width}x${size.height}.png`),fullPage:true});
    result.sizes.push({size,detailBox,menuBox,controls,serviceRows:lines.length});save();
  }
  await page.setViewportSize({width:390,height:844});
  await dots.scrollIntoViewIfNeeded();await dots.click();
  await page.locator('[data-compact-filter-panel]:visible').last().getByRole('button',{name:'Visit history',exact:true}).click();
  const visit=page.locator('dialog[open]').filter({has:page.getByRole('heading',{name:'Appointment & salon visit',exact:true})});
  await visit.waitFor();
  assert.equal(await page.locator('[data-compact-filter-panel]:visible').count(),0,'Visit dialog survives closing menu');
  await visit.getByRole('button',{name:'Close visit history',exact:true}).click();
  await page.waitForFunction(element=>document.activeElement===element,await dots.elementHandle());
  result.actions.push('Visit history opens its real read-only evidence and returns focus to dots');
  let sends=0;
  const countSends=request=>{if(request.method()==='POST'&&request.headers()['next-action'])sends++;};
  page.on('request',countSends);
  await dots.click();await page.locator('[data-compact-filter-panel]:visible').last().getByRole('button',{name:'Send booking link',exact:true}).click();
  const send=page.getByRole('dialog',{name:'Send booking link',exact:true});await send.waitFor();
  await send.getByLabel('Send to').waitFor();assert.equal(sends,0,'Opening sender makes no send request');
  assert.equal(await page.locator('[data-compact-filter-panel]:visible').count(),0);
  await send.getByLabel('Send to').selectOption('sms');
  await send.getByRole('button',{name:'Close Send booking link',exact:true}).click();
  await page.waitForFunction(element=>document.activeElement===element,await dots.elementHandle());
  await dots.click();await page.locator('[data-compact-filter-panel]:visible').last().getByRole('button',{name:'Send booking link',exact:true}).click();
  assert.equal(await send.getByLabel('Send to').inputValue(),'sms','Recipient selection survives closing and reopening');
  await page.keyboard.press('Escape');
  result.actions.push('Send booking link opens its existing form with no send, keeps channel draft, and closes on Escape');
  page.off('request',countSends);
  assert.deepEqual(result.pageErrors,[]);
  const fixtureSocket = server.isolatedSupabase.replace(/^http/, 'ws') + '/realtime/v1/websocket';
  result.expectedFixtureConsoleErrors = result.consoleErrors.filter(message => message.includes(fixtureSocket) && message.includes('404'));
  result.productConsoleErrors = result.consoleErrors.filter(message => !result.expectedFixtureConsoleErrors.includes(message));
  assert.deepEqual(result.productConsoleErrors,[],'No new product console errors; disposable fixture has no realtime server');
  result.passed=true;save();
  console.log(`Compact details passed ${result.sizes.length} real-app viewport checks and both secondary flows.`);
} catch(error) { result.passed=false;result.error=error.stack;save();throw error; }
finally { await context.close();await browser.close(); }

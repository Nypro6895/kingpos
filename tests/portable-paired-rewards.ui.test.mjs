import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright-core';
import { pairFlowFixture } from './helpers/portable-pair-flow-fixture.mjs';
import { randomUUID } from 'node:crypto';
import { workstationBrowserServer } from './helpers/portable-workstation-browser.mjs';

async function waitFor(predicate, message) {
  const end = Date.now() + 6000;
  while (!await predicate()) { if (Date.now() > end) throw Error(message); await new Promise(resolve => setTimeout(resolve, 15)); }
}

async function rewardsUI(label, run, viewport = { width: 1194, height: 834 }) {
  const f = await pairFlowFixture();
  await f.manage('create', null, 'reward-fixture-counter', '0012');
  const initial = await f.openPOS('reward-fixture-counter', '0012');
  const server = await workstationBrowserServer(f, { actualUI: true, benefitsJourney: true, modern: true, staffSession: initial });
  const expectedStaff = { keyId: initial.admission.key_id, generation: initial.admission.enrollment_generation };
  const browser = await chromium.launch({ executablePath: process.env.TEST_BROWSER_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
  const staff = await browser.newContext(), context = await browser.newContext({ viewport, hasTouch: true, timezoneId: 'America/Chicago' });
  const output = `artifacts/portable-reward-display-20261125/${label}`; fs.mkdirSync(output, { recursive: true });
  const errors = [];
  await staff.addCookies(server.staffCookies());
  for (const target of [staff, context]) {
    await target.addInitScript(() => {
      const interval = window.setInterval.bind(window);
      window.setInterval = (callback, delay, ...args) => interval(callback, delay === 2500 || delay === 1200 ? 60000 : delay, ...args);
    });
    await target.route('**/*', route => new URL(route.request().url()).origin === server.origin ? route.continue() : route.abort('blockedbyclient'));
  }
  const post = async (target, input) => {
    if (input.action === 'preview') {
      const heartbeat = await target.request.post(server.origin + '/api/pos/workstation', { headers: { Origin: server.origin }, data: { action: 'heartbeat', expectedStaff, dirty: true, pending: false, cartId: input.payload.cartId, revision: input.payload.revision } });
      assert.equal(heartbeat.status(), 200, await heartbeat.text());
    }
    const response = await target.request.post(server.origin + '/api/pos/workstation', { headers: { Origin: server.origin }, data: { ...input, ...(['heartbeat', 'preview', 'ack'].includes(input.action) ? { expectedStaff } : {}) } });
    const value = await response.json(); assert.equal(response.status(), 200, JSON.stringify(value)); return value;
  };
  const page = await context.newPage(); page.setDefaultTimeout(8000); page.on('pageerror', error => errors.push(error.message));
  const preview = (customer, revision = 'selected-1', amount = 0) => ({ cartId: 'reward-fixture-cart', revision, payload: { customer: customer ? { id: customer.id, name: customer.name, phone: customer.phone, visitId: customer.visitId } : null, selectedStaffId: null, staffLines: amount ? [{ id: 'line-fixture', staffId: '00000000-0000-4000-8000-000000000500', staffName: 'Anna', label: 'Manicure', serviceName: 'Manicure', amount }] : [], subtotal: amount, total: amount, totalBeforeTip: amount, tax: 0, discount: 0, tip: 0 } });
  try {
    const paired = await post(context, { action: 'pairCredentials', clientProtocol:3, accessId: 'reward-fixture-counter', passcode: '0012', requestId: randomUUID(), secret: 'b'.repeat(64) });
    const expectedCustomer = { workstationId: paired.current.id, generation: paired.current.generation };
    await post(staff, { action: 'heartbeat', dirty: false, pending: false, cartId: null, revision: null });
    await page.goto(server.origin + '/pos/customer-display');
    await page.getByLabel('Phone', { exact: true }).waitFor();
    await run({ f, server, browser, staff, context, page, post, preview, output, errors, expectedCustomer });
    assert.deepEqual(errors, []);
    await page.screenshot({ path: output + '/screen.png', fullPage: true });
    fs.writeFileSync(output + '/result.json', JSON.stringify({ passed: true, actualCustomerAndStaffComponents: true, actualWorkstationAPIAndSQL: true, actualRewardsHTTPRoute: true, rewardGiftFallbackPollsPostponedTo60000ms: true, boundaries: ['synthetic portable Auth', 'reward/gift domain RPC fixture; no ledger or provider operation', 'Supabase realtime delivery over loopback SSE'], calls: server.benefits.calls, frames: server.frames, errors }, null, 2));
  } catch (error) {
    await page.screenshot({ path: output + '/failed.png', fullPage: true });
    fs.writeFileSync(output + '/failure.json', JSON.stringify({ passed: false, error: error.message, body: await page.locator('body').innerText(), benefitsHtml: await page.locator('[data-customer-display-benefits]').innerHTML().catch(()=>''), calls: server.benefits.calls, trace: server.trace, errors }, null, 2));
    throw error;
  } finally { server.benefits.releaseReads(); server.benefits.releaseGiftReads(); server.journey.releasePhone(); server.journey.releaseServices(); await browser.close(); await server.close(); await f.close(); }
}

test('paired waiting guest shows selected customer reward card beside gift cards before services, and Use reward records consent', { timeout: 45000 }, async () => {
  await rewardsUI('waiting-use-reward', async ({ server, page, staff, post, preview, output }) => {
    const customer = server.benefits.customers[0];
    await server.benefits.select(customer);
    await post(staff, { action: 'preview', payload: preview(customer) });
    const benefits = page.locator('[data-customer-display-benefits]');
    await benefits.locator('[data-reward-checkout]').waitFor();
    await benefits.getByText('150 points available', { exact: true }).waitFor();
    await page.getByRole('region', { name: 'Gift cards', exact: true }).waitFor();
    assert.match(await benefits.innerText(), /NENE/);
    await page.screenshot({ path: output + '/waiting-reward-gift.png' });
    await benefits.getByRole('button', { name: 'Use Reward', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Use reward', exact: true }); await dialog.waitFor();
    await dialog.getByRole('button', { name: 'Use 100 points', exact: true }).click();
    await waitFor(() => server.benefits.states.get(customer.id)?.request?.status === 'requested', 'Customer reward request was not recorded while services are still below the existing minimum.');
    assert.equal(server.benefits.states.get(customer.id).request.quote, null, 'waiting rewards must not bypass the minimum eligible-services quote');
    assert.equal(server.benefits.calls.some(call => call.name === 'reward_display' && call.args.p_op === 'request' && call.args.p_args.consent === true), true);
  });
});

test('staff Ask customer prompts immediately and both decline and confirmed decisions reach staff without fallback polling', { timeout: 50000 }, async () => {
  await rewardsUI('staff-ask-decline', async ({ server, page, staff, post, preview, output, errors }) => {
    const customer = server.benefits.customers[0];
    await server.benefits.select(customer);
    const receipt = preview(customer, 'with-services-1', 50);
    server.seedDraft(receipt.payload);
    await post(staff, { action: 'preview', payload: receipt });
    const staffPage = await staff.newPage(); staffPage.on('pageerror', error => errors.push(error.message));
    await staffPage.goto(server.origin + '/pos/portable');
    const rewardsLauncher=staffPage.locator('[data-pos-rewards-launcher] summary');await rewardsLauncher.waitFor();await rewardsLauncher.click();
    await staffPage.getByRole('button', { name: 'Ask customer', exact: true }).waitFor();
    await page.locator('[data-reward-checkout]').waitFor();
    const start = performance.now();
    await staffPage.getByRole('button', { name: 'Ask customer', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Use reward', exact: true });
    await dialog.waitFor();
    const elapsed = performance.now() - start;
    assert.ok(elapsed < 2000, `Ask customer took ${Math.round(elapsed)}ms, suggesting it relied on the 2500ms fallback poll.`);
    await page.screenshot({ path: output + '/ask-customer.png' });
    await dialog.getByRole('button', { name: 'Not now', exact: true }).click();
    await waitFor(() => server.benefits.states.get(customer.id)?.request?.status === 'cancelled', 'Declining must cancel the current suggested reward.');
    await staffPage.getByText('Reward declined for this visit. You may choose again.', { exact: true }).waitFor();
    assert.match(await staffPage.locator('body').innerText(), /TOTAL\s*\$50\.00/, 'declining must preserve the full employee bill');
    await staffPage.getByRole('button', { name: 'Ask customer', exact: true }).click();
    await dialog.waitFor();
    server.benefits.failNextConfirm = true;
    await dialog.getByRole('button', { name: 'Use 100 points', exact: true }).click();
    await dialog.getByRole('alert').waitFor();
    assert.equal(await dialog.isVisible(), true, 'failed confirmation must keep the customer decision open');
    assert.equal(server.benefits.states.get(customer.id).request.status, 'suggested');
    await dialog.getByRole('button', { name: 'Retry rewards', exact: true }).click();
    await waitFor(async () => !await dialog.getByRole('button', { name: 'Use 100 points', exact: true }).isDisabled(), 'Refreshing should make the current quote available for retry.');
    await dialog.getByRole('button', { name: 'Use 100 points', exact: true }).click();
    await waitFor(() => server.benefits.states.get(customer.id)?.request?.status === 'confirmed', 'Confirmed decision did not reach the shared visit.');
    try {
      await staffPage.locator('[data-reward-visit]').getByText(/Confirmed · applied when this ticket is paid/).waitFor({ timeout: 3000 });
      const bill = await staffPage.locator('body').innerText();
      assert.match(bill,/Discount\s*-\$5\.00/,'customer confirmation applies the exact existing reward discount');assert.match(bill,/TOTAL\s*\$45\.00/,'the final payable total remains exact across the approved Save footer placement');
    } catch (error) {
      fs.writeFileSync(output + '/staff-confirmation-diagnostic.json', JSON.stringify({ body: await staffPage.locator('body').innerText(), rewards: await staffPage.locator('[data-reward-visit]').allTextContents(), frames: server.frames }, null, 2));
      throw error;
    }
    assert.ok(server.frames.some(({ envelope }) => envelope.kind === 'preview' && Number(envelope.payload.benefitsRevision) > 0 && envelope.signature.length > 60), 'staff changes must publish a signed refreshed preview');
    assert.ok(server.frames.some(({ envelope }) => envelope.kind === 'intent' && envelope.payload.kind === 'benefitsChanged' && envelope.payload.domain === 'rewards' && envelope.signature.length > 60), 'customer changes must publish a signed benefits intent back to staff');
    fs.writeFileSync(output + '/timing.json', JSON.stringify({ loopbackAskCustomerMs: elapsed, notInternetOrPhysicalDeviceAcceptance: true }, null, 2));
  });
});

test('portrait iPad keeps the reward card and gift area usable without horizontal clipping', { timeout: 45000 }, async () => {
  await rewardsUI('portrait-reward-gift', async ({ server, page, staff, post, preview, output }) => {
    const customer = server.benefits.customers[0];
    await server.benefits.select(customer);
    await post(staff, { action: 'preview', payload: preview(customer, 'portrait-customer') });
    const benefits = page.locator('[data-customer-display-benefits]');
    await benefits.getByText('150 points available', { exact: true }).waitFor();
    const rewardBounds = await benefits.locator('[data-reward-checkout]').boundingBox();
    const useBounds = await benefits.getByRole('button', { name: 'Use Reward', exact: true }).boundingBox();
    assert.ok(rewardBounds.y >= 0 && rewardBounds.y + rewardBounds.height <= 1180, JSON.stringify(rewardBounds));
    assert.ok(useBounds.y >= 0 && useBounds.y + useBounds.height <= 1180, JSON.stringify(useBounds));
    await page.screenshot({ path: output + '/assigned-top-without-scroll.png' });
    await benefits.getByRole('button', { name: 'Use Reward', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Use reward', exact: true }); await dialog.waitFor();
    const bounds = await dialog.boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 820, JSON.stringify(bounds));
    await dialog.getByRole('button', { name: 'Not now', exact: true }).click();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
  }, { width: 820, height: 1180 });
});

test('an old in-flight reward read cannot paint the previous customer after a verified customer switch', { timeout: 45000 }, async () => {
  await rewardsUI('late-reward-read', async ({ server, page, staff, post, preview }) => {
    const [first, next] = server.benefits.customers;
    await server.benefits.select(first);
    server.benefits.holdReads = true;
    await post(staff, { action: 'preview', payload: preview(first, 'slow-first') });
    await waitFor(() => server.benefits.readWaiters.length > 0, 'The first reward read did not reach the held domain boundary.');
    await server.benefits.select(next);
    await post(staff, { action: 'preview', payload: preview(next, 'new-customer') });
    await page.getByText(/Welcome back, LILY/).waitFor();
    server.benefits.releaseReads();
    await page.locator('[data-reward-checkout]').getByText('25 points available', { exact: true }).waitFor();
    assert.equal(await page.locator('[data-customer-display-benefits]').getByText(/150 points/).count(), 0);
  });
});

test('gift reads wait for the current customer gift session instead of exposing the prior customer session', { timeout: 45000 }, async () => {
  await rewardsUI('gift-session-scope-race', async ({ server, page, staff, post, preview, expectedCustomer }) => {
    const [first, next] = server.benefits.customers;
    await server.benefits.select(first);
    await post(staff, { action: 'preview', payload: preview(first, 'gift-first') });
    await page.locator('[data-reward-checkout]').getByText('150 points available', { exact: true }).waitFor();
    await server.benefits.select(next, { syncGift: false });
    await post(staff, { action: 'preview', payload: preview(next, 'gift-next-pending') });
    await page.locator('[data-reward-checkout]').getByText('25 points available', { exact: true }).waitFor();
    const before = server.benefits.calls.length;
    const response = await page.evaluate(async input => { try { await window.fixture.request(input, 'customer', input.expectedCustomer); return 200; } catch (error) { return error.status; } }, { action: 'customerAction', expectedCustomer, command: 'gift', input: { op: 'read', checkout: { cartId: 'reward-fixture-cart', revision: 'gift-next-pending', customerId: next.id, visitId: next.visitId } } });
    assert.equal(response, 409);
    assert.equal(server.benefits.calls.slice(before).some(call => call.name === 'gift_card_display'), false);
    assert.equal(await page.getByText('Selected: $25.00', { exact: true }).count(), 0);
    await server.benefits.syncGift(next);
    await post(staff, { action: 'preview', payload: preview(next, 'gift-next-ready') });
    await page.getByRole('region', { name: 'Gift cards', exact: true }).waitFor();
  });
});

test('changing guest customer cannot display or use the prior rewards while the cloud draft still belongs to that prior customer', { timeout: 45000 }, async () => {
  await rewardsUI('customer-scope-race', async ({ server, page, staff, post, preview, expectedCustomer }) => {
    const [first, next] = server.benefits.customers;
    await server.benefits.select(first);
    await post(staff, { action: 'preview', payload: preview(first, 'first-customer') });
    await page.locator('[data-reward-checkout]').getByText('150 points available', { exact: true }).waitFor();
    const before = server.benefits.calls.length;
    await post(staff, { action: 'preview', payload: preview(next, 'next-customer-pending') });
    await page.getByText(/Welcome back, LILY/).waitFor();
    const oldPoints = page.locator('[data-customer-display-benefits]').getByText(/150 points/);
    assert.equal(await oldPoints.count(), 0, 'prior customer points must disappear on the verified preview identity change');
    assert.ok(await page.locator('[data-customer-display-benefits] [data-reward-checkout]').count() <= 1, 'one current reward card must replace the previous identity');
    const response = await page.evaluate(async input => { try { await window.fixture.request(input, 'customer', input.expectedCustomer); return 200; } catch (error) { return error.status; } }, { action: 'customerAction', expectedCustomer, command: 'rewards', input: { op: 'request', args: { offerId: 'five-off', consent: true }, checkout: { cartId: 'reward-fixture-cart', revision: 'next-customer-pending', customerId: next.id, visitId: next.visitId } } });
    assert.equal(response, 409);
    assert.equal(server.benefits.calls.slice(before).some(call => call.name === 'reward_display' && call.args.p_op === 'request'), false, 'no reward mutation may reach the old cloud customer');
    await server.benefits.select(next);
    await post(staff, { action: 'preview', payload: preview(next, 'next-customer-saved') });
    const card = page.locator('[data-reward-checkout]');
    await card.getByText('25 points available', { exact: true }).waitFor();
    assert.equal(await card.getByRole('button', { name: 'Use Reward', exact: true }).count(), 0, 'insufficient points retain the existing affordability rule');
    assert.equal(await oldPoints.count(), 0);
  });
});

test('check-in points belong directly below Welcome and above services, with no reward panel after confirmation', { timeout: 45000 }, async () => {
  await rewardsUI('checkin-welcome-points', async ({ page, output }) => {
    await page.getByLabel('Phone', { exact: true }).pressSequentially('4145550101');
    const services = page.locator('[data-customer-display-service-select]'); await services.waitFor();
    const points = services.locator('[data-checkin-reward-points]'); await points.waitFor();
    assert.match(await points.innerText(), /150/);
    const position = await services.evaluate(element => {
      const heading = element.querySelector('h1,h2,h3'), points = element.querySelector('[data-checkin-reward-points]'), option = [...element.querySelectorAll('button')].find(button => button.textContent.includes('Manicure'));
      return { heading: heading?.getBoundingClientRect().bottom, pointsTop: points?.getBoundingClientRect().top, pointsBottom: points?.getBoundingClientRect().bottom, services: option?.getBoundingClientRect().top };
    });
    assert.ok(position.heading <= position.pointsTop && position.pointsBottom <= position.services, JSON.stringify(position));
    await page.screenshot({ path: output + '/welcome-points-services.png' });
    await services.getByRole('button', { name: /Manicure/ }).click();
    await services.getByRole('button', { name: 'Confirm check-in', exact: true }).click();
    await page.getByRole('heading', { name: "You're checked in!", exact: true }).waitFor();
    assert.equal(await page.locator('[data-reward-visit],[data-reward-checkout],[data-checkin-reward-points]').count(), 0, 'check-in confirmation must not create the old detached top reward panel');
  });
});

test('Change customer immediately hides previous reward balance and gift selection while phone identity is being replaced', { timeout: 45000 }, async () => {
  await rewardsUI('change-customer-clears-benefits', async ({ server, page, staff, post, preview }) => {
    const customer = server.benefits.customers[0];
    server.benefits.giftApproved = true;
    await server.benefits.select(customer);
    await post(staff, { action: 'preview', payload: preview(customer, 'checkout-change-1', 50) });
    await page.locator('[data-reward-checkout]').getByText('150 points available', { exact: true }).waitFor();
    await page.getByText('Selected: $25.00', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Change', exact: true }).click();
    await page.getByLabel('Phone', { exact: true }).waitFor();
    assert.equal(await page.locator('[data-reward-checkout],[data-customer-display-benefits]').getByText(/150 points|NENE/).count(), 0);
    assert.equal(await page.getByText('Selected: $25.00', { exact: true }).count(), 0);
    assert.equal(await page.locator('.customer-gift-toolbar').count(), 0);
  });
});

test('a delayed previous-customer gift reply cannot restore an old card after the signed customer changes', { timeout: 45000 }, async () => {
  await rewardsUI('late-gift-reply', async ({ server, page, staff, post, preview }) => {
    const [first, next] = server.benefits.customers;
    server.benefits.giftApproved = true;
    await server.benefits.select(first);
    await post(staff, { action: 'preview', payload: preview(first, 'gift-reply-first', 50) });
    await page.getByText('Selected: $25.00', { exact: true }).waitFor();
    server.benefits.holdGiftReads = true;
    await post(staff, { action: 'preview', payload: preview(first, 'gift-reply-in-flight', 50) });
    await waitFor(() => server.benefits.giftReadWaiters.length > 0, 'Expected the old customer gift read to be held.');
    server.benefits.giftApproved = false;
    await server.benefits.select(next);
    await post(staff, { action: 'preview', payload: preview(next, 'gift-reply-next', 50) });
    await page.getByText(/Welcome back, LILY/).waitFor();
    assert.equal(await page.getByText('Selected: $25.00', { exact: true }).count(), 0);
    server.benefits.releaseGiftReads();
    await page.locator('[data-reward-checkout]').getByText('25 points available', { exact: true }).waitFor();
    await page.getByRole('region', { name: 'Gift cards', exact: true }).waitFor();
    assert.equal(await page.getByText('Selected: $25.00', { exact: true }).count(), 0);
    assert.equal(await page.locator('[data-reward-checkout]').getByText(/150 points/).count(), 0);
  });
});

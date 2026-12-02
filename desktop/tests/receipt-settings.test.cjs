'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { tmpdir } = require('node:os');
const { receiptHtml } = require('../checkin-receipt.cjs');
const { createReceiptPrinter } = require('../receipt-print.cjs');
const { allowedPage } = require('../policy.cjs');
const { OfflineShell } = require('../offline-shell.cjs');
const main = fs.readFileSync(path.join(__dirname, '../main.cjs'), 'utf8');
const scope = '10000000-0000-4000-8000-000000000001:20000000-0000-4000-8000-000000000001';
const receipt = { queueNumber: 12, businessDate: '2026-12-01', visitId: randomUUID(), salonName: 'King Nails', customerName: 'Kim <script>', cells: [[1, 1], [2, 2]] };
const job = () => ({ version: 1, jobId: randomUUID(), kind: 'receipt', receiptId: randomUUID(), title: 'Receipt', paper: '80mm', html: '<!doctype html><html data-reylumi-receipt-document="1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'"><body>Receipt</body></html>' });

test('check-in layout honors 58/80 mm, hidden name, escaped footer and disabled printing', () => {
  const narrow = receiptHtml({ ...receipt, printSettings: { paperWidth: 58, showCustomerName: false, footer: 'Thank you\n<script>alert(1)</script>' } });
  assert.match(narrow, /size:58mm 160mm/);
  assert.match(narrow, /width:36mm/);
  assert.doesNotMatch(narrow, /Kim/);
  assert.match(narrow, /Thank you\n&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(narrow, /<script>/);
  const standard = receiptHtml(receipt);
  assert.match(standard, /size:80mm 160mm/);
  assert.match(standard, /Kim &lt;script&gt;/);
  assert.throws(() => receiptHtml({ ...receipt, printSettings: { enabled: false } }), /turned off/);
});

test('receipt IPC accepts only the current main POS frame and blocks print during installer handoff', async () => {
  const frame = { url: 'https://fixture.test/pos/portable' };
  const wc = { mainFrame: frame };
  const calls = [];
  let handler;
  const context = { win: { webContents: wc }, config: { origin: 'https://fixture.test' }, allowedPage, installing: false,
    offlineShell: { printReadiness: value => ({ ready: value === scope }) },
    receiptPrinter: { print: value => { calls.push(value); return { status: 'submitted' }; } },
    ipcMain: { handle: (_name, callback) => { handler = callback; } } };
  vm.runInNewContext(main.match(/function trusted\(event\) \{[\s\S]*?\n\}/)[0] + '\n' + main.match(/ipcMain\.handle\('kingpos:receipt-print',[\s\S]*?\n  \}\);/)[0], context);
  const valid = { sender: wc, senderFrame: frame };
  for (const event of [{ sender: {}, senderFrame: frame }, { sender: wc, senderFrame: { url: frame.url } }]) await assert.rejects(handler(event, { method: 'print', job: job() }), /Access denied/);
  frame.url = 'https://attacker.test/pos/portable';
  await assert.rejects(handler(valid, { method: 'print', job: job() }), /Access denied/);
  frame.url = 'https://fixture.test/pos/portable';
  assert.equal((await handler(valid, { method: 'readiness', scope })).ready, true);
  await assert.rejects(handler(valid, { method: 'unknown' }), /Invalid receipt/);
  context.installing = true;
  await assert.rejects(handler(valid, { method: 'print', job: job() }), /Windows update/);
  assert.equal(calls.length, 0);
  context.installing = false;
  assert.equal((await handler(valid, { method: 'print', job: job() })).status, 'submitted');
});

test('native lock cancels the receipt dialog before clearing the authorized workspace', () => {
  const effects = [];
  let handler;
  vm.runInNewContext(main.match(/ipcMain\.on\('kingpos:offline-lock',[\s\S]*?\n  \}\);/)[0], {
    trusted: event => event.allowed,
    receiptPrinter: { cancel: () => effects.push('cancel') }, offlineShell: { lock: () => effects.push('lock') },
    ipcMain: { on: (_name, callback) => { handler = callback; } }
  });
  const denied = { allowed: false };
  handler(denied); assert.equal(denied.returnValue, false); assert.deepEqual(effects, []);
  const accepted = { allowed: true };
  handler(accepted); assert.equal(accepted.returnValue, true); assert.deepEqual(effects, ['cancel', 'lock']);
});

function printerFixture({ deferLoad = false } = {}) {
  const windows = [], requests = [], shell = { epoch: 0 };
  let loaded;
  class Window {
    constructor(options) { this.options = options; this.destroyed = false; this.webContents = { setWindowOpenHandler() {}, on() {}, print: (options, done) => { requests.push(options); done(true); } }; windows.push(this); }
    on() {} isDestroyed() { return this.destroyed; } destroy() { this.destroyed = true; }
    loadURL() { return deferLoad ? new Promise(resolve => { loaded = resolve; }) : Promise.resolve(); }
  }
  const partition = { setPermissionRequestHandler() {}, webRequest: { onBeforeRequest() {} } };
  return { printer: createReceiptPrinter({ BrowserWindow: Window, session: { fromPartition: () => partition }, offlineShell: shell, vault: {} }), windows, requests, shell, load: () => loaded() };
}

test('system receipt adapter selects exact 58/80/A4 page sizes without silent printing', async () => {
  const fixture = printerFixture();
  for (const paper of ['58mm', '80mm', 'a4']) assert.equal((await fixture.printer.print({ ...job(), paper })).status, 'submitted');
  assert.deepEqual(fixture.requests.map(value => value.pageSize), [{ width: 58000, height: 297000 }, { width: 80000, height: 297000 }, 'A4']);
  assert.ok(fixture.requests.every(value => value.silent === false));
  assert.ok(fixture.windows.every(value => value.options.webPreferences.javascript === false && value.destroyed));
});

test('receipt load racing a session change fails before any OS printing; lock cancellation resolves safely', async () => {
  const fixture = printerFixture({ deferLoad: true });
  const pending = fixture.printer.print(job());
  assert.equal(fixture.printer.isBusy(), true);
  fixture.shell.epoch++;
  fixture.load();
  assert.equal((await pending).status, 'failed');
  assert.equal(fixture.requests.length, 0);
  assert.equal(fixture.printer.isBusy(), false);
  const cancelled = fixture.printer.print(job());
  fixture.printer.cancel();
  fixture.load();
  assert.equal((await cancelled).status, 'cancelled');
  assert.equal(fixture.requests.length, 0);
});

test('atomic web generation updates recompute print readiness from the new authorized main shell', async () => {
  const directory = fs.mkdtempSync(path.join(tmpdir(), 'reylumi-receipt-generation-'));
  const codec = { encryptString: value => Buffer.from(value), decryptString: value => Buffer.from(value).toString() };
  const body = Buffer.from('window.receiptFixture=true;'), build = 'dpl_1234567890123456789012345678';
  const file = { path: '/_next/static/chunks/fixture-12345678.js', bytes: body.length, sha256: createHash('sha256').update(body).digest('hex') };
  let authorized = true;
  const shell = new OfflineShell(directory, codec, 'https://fixture.test', async request => {
    const pathname = new URL(request.url).pathname;
    if (pathname === '/experience-build-assets.json') return Response.json({ deploymentId: build, version: 'fixture', files: [file], totalBytes: body.length });
    if (pathname === '/pos/portable') return new Response(`<main data-portable-pos-shell data-build="${build}" data-receipt-local-scope="${scope}" data-receipt-local-commands="${authorized}"></main>`, { headers: { 'content-type': 'text/html' } });
    return new Response(body);
  });
  try {
    await shell.prepare(scope);
    assert.equal(shell.printReadiness(scope).ready, true);
    authorized = false;
    await shell.prepareUpdate(scope, build);
    assert.equal(shell.printReadiness(scope).ready, false);
    assert.equal(shell.meta('prepared').deploymentId, build);
    authorized = true;
    await shell.prepareUpdate(scope, build);
    assert.equal(shell.printReadiness(scope).ready, true);
    shell.lock(); assert.equal(shell.printReadiness(scope).ready, false);
  } finally { shell.close(); fs.rmSync(directory, { recursive: true, force: true }); }
});

'use strict';
// Run with Electron. Local HTTP and an owned disposable profile only.
const { app, BrowserWindow, session } = require('electron');
const { createServer } = require('node:http');
const { mkdtempSync, mkdirSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const assert = require('node:assert/strict');
const { OfflineShell } = require('../offline-shell.cjs');
const { rendererSessionRequest } = require('../policy.cjs');

const output = resolve(__dirname, '../../artifacts/customer-checkin-unavailable-20261216/electron-origin');
mkdirSync(output, { recursive: true });
const profile = mkdtempSync(join(tmpdir(), 'kingpos-customer-origin-'));
app.setPath('userData', profile);
app.setPath('sessionData', profile);
app.on('window-all-closed', () => {});
const report = { electron: process.versions.electron, chromium: process.versions.chrome, rendererSandbox: true, localOnly: true, disposableProfile: true, records: [], modes: [] };
const codec = { encryptString: value => Buffer.from(value), decryptString: value => Buffer.from(value).toString() };
let origin, window, shell;
const server = createServer((request, response) => {
  let body = '';
  request.on('data', chunk => { body += chunk; });
  request.on('end', () => {
    const cookie = request.headers.cookie || '';
    const hasCustomerCookie = cookie.includes('probe-customer=customer-only');
    const hasStaffCookie = cookie.includes('probe-staff=staff-only');
    report.records.push({ method: request.method, path: request.url, origin: request.headers.origin ?? null, hasCustomerCookie, hasStaffCookie, body });
    if (request.method === 'GET') {
      response.writeHead(200, { 'Content-Type': 'text/html' });
      response.end('<!doctype html><html><body><main data-desktop-customer-shell data-portable-pos-shell>Isolated Electron origin regression</main></body></html>');
      return;
    }
    const accepted = request.headers.origin === origin;
    response.writeHead(accepted ? 200 : 403, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ ok: accepted, hasCustomerCookie, hasStaffCookie, body }));
  });
});

async function run() {
  await app.whenReady();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = 'http://127.0.0.1:' + server.address().port;
  const customer = session.fromPartition('customer-origin-regression');
  const staff = session.fromPartition('staff-origin-regression');
  await customer.cookies.set({ url: origin, name: 'probe-customer', value: 'customer-only', path: '/', httpOnly: true, sameSite: 'lax' });
  await staff.cookies.set({ url: origin, name: 'probe-staff', value: 'staff-only', path: '/', httpOnly: true, sameSite: 'lax' });
  const payloads = [
    { action: 'customerAction', command: 'phone', input: { phone: '4145550102' } },
    { action: 'customerAction', command: 'phone', input: { phone: '4145550102', name: 'Synthetic Nguyễn' } },
  ];
  for (const mode of ['customer-before-fix', 'customer-with-helper', 'staff-with-helper']) {
    const partition = mode === 'staff-with-helper' ? staff : customer;
    const customerMode = mode !== 'staff-with-helper';
    const observed = [];
    partition.webRequest.onBeforeRequest((details, callback) => callback({ cancel: new URL(details.url).origin !== origin }));
    const fetcher = request => {
      observed.push({ method: request.method, origin: request.headers.get('Origin'), initiatorOrigin: request.initiatorOrigin ?? null });
      return partition.fetch(mode === 'customer-before-fix' ? request : rendererSessionRequest(request, origin), { bypassCustomProtocolHandlers: true });
    };
    shell = new OfflineShell(join(profile, mode), codec, origin, fetcher, { screenOnly: customerMode, authorized: async () => true });
    partition.protocol.handle('http', request => shell.handle(request));
    window = new BrowserWindow({ show: false, webPreferences: { session: partition, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true } });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    await window.loadURL(origin + (customerMode ? '/pos/portable/display' : '/pos/portable'));
    const sandbox = await window.webContents.executeJavaScript('typeof require === "undefined" && typeof process === "undefined"');
    assert.equal(sandbox, true, 'renderer has no Node integration');
    const results = await window.webContents.executeJavaScript(`(async()=>{const output=[];for(const payload of ${JSON.stringify(payloads)}){const response=await fetch('/api/pos/workstation',{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});output.push({status:response.status,body:await response.json()});}return output;})()`);
    report.modes.push({ mode, observed, results });
    assert.deepEqual(results.map(result => result.status), mode === 'customer-before-fix' ? [403, 403] : [200, 200]);
    for (const [index, result] of results.entries()) {
      assert.equal(result.body.hasCustomerCookie, customerMode);
      assert.equal(result.body.hasStaffCookie, !customerMode, 'staff and customer partitions stay isolated');
      assert.deepEqual(JSON.parse(result.body.body), payloads[index], 'phone/name JSON body arrives unchanged');
    }
    assert.ok(observed.filter(request => request.method === 'POST').every(request => request.origin === null && request.initiatorOrigin === origin));
    window.destroy(); window = null;
    partition.protocol.unhandle('http');
    shell.close(); shell = null;
  }
  report.passed = true;
  writeFileSync(join(output, 'result.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ passed: true, electron: report.electron, modes: report.modes.map(mode => ({ mode: mode.mode, statuses: mode.results.map(result => result.status) })), evidence: join(output, 'result.json') }));
}

run().then(() => { server.close(); app.exit(0); }).catch(error => {
  writeFileSync(join(output, 'failure.json'), JSON.stringify({ ...report, error: error.stack }, null, 2));
  console.error(error.stack);
  window?.destroy(); shell?.close(); server.close(); app.exit(1);
});

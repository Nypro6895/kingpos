// Actual TLS socket + exact production Next build for Secure-cookie QA. Keys
// exist only in memory; nothing is installed in Windows or its trust store.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import https from 'node:https';
import tls from 'node:tls';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import next from 'next';

const directory = path.resolve(process.env.PORTABLE_QA_RUNTIME || 'artifacts/portable-completion-20261215/actual-next-final-r2');
const runtime = JSON.parse(fs.readFileSync(path.join(directory, 'browser-qa.json')));
assert.equal(path.resolve(runtime.source), process.cwd());
assert.equal(runtime.fixture.syntheticOnly, true);
assert.equal(runtime.server.productionCredentialsLoaded, false);
assert.equal(process.env.KINGPOS_DISABLE_BACKGROUND_DISPATCH, '1');
assert.equal(process.env.REYLUMI_DISABLE_BACKGROUND_DISPATCH, '1');
assert.match(process.env.KINGPOS_BUILD_OUTPUT || '', /^\.next-portable-completion-[a-z0-9-]+-qa$/);
const port = Number(process.env.PORTABLE_QA_HTTPS_PORT);
assert.ok(Number.isSafeInteger(port) && port > 1024 && port < 65536);
const base = 'https://127.0.0.1:' + port;
const pem = execFileSync('C:/Program Files/Git/usr/bin/openssl.exe', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1,DNS:localhost', '-days', '1', '-keyout', '-', '-out', '-'], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
const key = pem.match(/-----BEGIN PRIVATE KEY-----[\s\S]+?-----END PRIVATE KEY-----/)?.[0];
const cert = pem.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/)?.[0];
assert.ok(key && cert);
// Next can fetch its own server-action redirect. Trust only this ephemeral
// certificate inside this disposable process; Windows/browser stores stay as-is.
tls.setDefaultCACertificates([...tls.getCACertificates('default'), cert]);
const app = next({ dev: false, dir: process.cwd(), hostname: '127.0.0.1', port });
await app.prepare();
const handler = app.getRequestHandler();
const server = https.createServer({ key, cert }, (request, response) => {
  if (request.headers.host !== new URL(base).host) { response.writeHead(400); response.end(); return; }
  // This value derives from this actual TLS listener, never forwarded input.
  request.headers['x-forwarded-proto'] = 'https';
  request.headers['x-forwarded-host'] = new URL(base).host;
  void handler(request, response);
});
await new Promise(resolve => server.listen(port, '127.0.0.1', resolve));
runtime.server = { ...runtime.server, base, pid: process.pid, dist: process.env.KINGPOS_BUILD_OUTPUT, directTls: true, fixtureRsaConfigured: true, keysPersisted: false };
const metadata = { base, source: process.cwd(), pid: process.pid, directTls: true, loopbackOnly: true, ephemeralCertificateSha256: createHash('sha256').update(cert).digest('hex'), keysPersisted: false, processOnlyTlsTrust: true, trustStoreChanged: false, productionCredentialsLoaded: false };
fs.writeFileSync(path.join(directory, 'browser-qa-https.json'), JSON.stringify(runtime, null, 2));
fs.writeFileSync(path.join(directory, 'direct-https-qa.json'), JSON.stringify(metadata, null, 2));
console.log(JSON.stringify(metadata));
await new Promise(resolve => { const timer = setInterval(() => { if (fs.existsSync(path.join(directory, 'stop-owned-runtime'))) { clearInterval(timer); resolve(); } }, 1000); });
await new Promise(resolve => server.close(resolve));
await app.close();

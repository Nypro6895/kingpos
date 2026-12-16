// Disposable loopback TLS for production Secure-cookie browser QA. No trust
// store changes, persisted keys, application changes or external forwarding.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import https from 'node:https';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const directory = path.resolve(process.env.PORTABLE_QA_RUNTIME || 'artifacts/portable-completion-20261215/actual-next-final-r2');
const runtime = JSON.parse(fs.readFileSync(path.join(directory, 'browser-qa.json')));
assert.equal(path.resolve(runtime.source), process.cwd());
assert.equal(runtime.fixture.syntheticOnly, true);
assert.equal(runtime.server.productionCredentialsLoaded, false);
const target = new URL(runtime.server.base);
assert.equal(target.hostname, '127.0.0.1');
assert.equal(target.protocol, 'http:');
const pem = execFileSync('C:/Program Files/Git/usr/bin/openssl.exe', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1,DNS:localhost', '-days', '1', '-keyout', '-', '-out', '-'], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
const key = pem.match(/-----BEGIN PRIVATE KEY-----[\s\S]+?-----END PRIVATE KEY-----/)?.[0];
const cert = pem.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/)?.[0];
assert.ok(key && cert, 'Ephemeral TLS fixture generated in memory');
let base;
const proxy = https.createServer({ key, cert }, (request, response) => {
  if (request.headers.host !== new URL(base).host || !request.url?.startsWith('/') || request.url.startsWith('//')) { response.writeHead(400); response.end(); return; }
  const upstream = http.request(new URL(request.url, target), { method: request.method, headers: { ...request.headers, host: new URL(base).host, 'x-forwarded-host': new URL(base).host, 'x-forwarded-proto': 'https' } }, incoming => {
    const headers = { ...incoming.headers };
    if (headers.location?.startsWith(target.origin)) headers.location = base + headers.location.slice(target.origin.length);
    response.writeHead(incoming.statusCode || 502, headers);
    incoming.pipe(response);
  });
  upstream.on('error', () => { response.writeHead(502); response.end('Owned fixture is unavailable.'); });
  request.pipe(upstream);
});
await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve));
base = 'https://127.0.0.1:' + proxy.address().port;
const metadata = { base, target: target.origin, source: process.cwd(), pid: process.pid, loopbackOnly: true, ephemeralCertificateSha256: createHash('sha256').update(cert).digest('hex'), keysPersisted: false, trustStoreChanged: false, productionCredentialsLoaded: false };
fs.writeFileSync(path.join(directory, 'https-qa.json'), JSON.stringify(metadata, null, 2));
console.log(JSON.stringify(metadata));
await new Promise(resolve => { const timer = setInterval(() => { if (fs.existsSync(path.join(directory, 'stop-owned-https'))) { clearInterval(timer); resolve(); } }, 1000); });
await new Promise(resolve => proxy.close(resolve));

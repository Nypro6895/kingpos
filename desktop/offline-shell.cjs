'use strict';
const { DatabaseSync } = require('node:sqlite');
const { mkdirSync } = require('node:fs');
const { join } = require('node:path');
const ROOT = '/pos/portable';
function localPrintCommands(html, scope) {
  const shellTag = html.match(/<main\b[^>]*\bdata-portable-pos-shell\b[^>]*>/i)?.[0] ?? '';
  return shellTag.includes('data-receipt-local-commands="true"') && shellTag.match(/data-receipt-local-scope="([^"]+)"/)?.[1] === scope;
}
// An installed, authorized workspace is not a time-limited browser cache.
// Publish a complete generation atomically; never cache API responses or POSTs.
class OfflineShell {
  constructor(directory, codec, origin, fetcher, options = {}) {
    mkdirSync(directory, { recursive: true });
    this.codec = codec; this.origin = origin; this.fetcher = fetcher; this.epoch = 0;
    this.pending = Promise.resolve();
    this.root = options.screenOnly ? '/pos/portable/display' : ROOT;
    this.marker = options.screenOnly ? 'data-desktop-customer-shell' : 'data-portable-pos-shell';
    this.screenOnly = options.screenOnly === true;
    this.authorized = options.authorized;
    this.blockedDocument = options.blockedDocument;
    this.db = new DatabaseSync(join(directory, 'workspace.sqlite'));
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS resources(url TEXT PRIMARY KEY,body BLOB NOT NULL); CREATE TABLE IF NOT EXISTS metadata(key TEXT PRIMARY KEY,body BLOB NOT NULL);');
  }
  encode(value) { return this.codec.encryptString(JSON.stringify(value)); }
  decode(value) { return JSON.parse(this.codec.decryptString(Buffer.from(value))); }
  meta(key) { const row = this.db.prepare('SELECT body FROM metadata WHERE key=?').get(key); return row ? this.decode(row.body) : null; }
  setMeta(key, value) { this.db.prepare('INSERT OR REPLACE INTO metadata VALUES(?,?)').run(key, this.encode(value)); }
  lock() { this.epoch++; this.db.exec("DELETE FROM resources; DELETE FROM metadata;"); }
  retireAuthority() {
    // Staff PIN reentry can rotate generation within the same POS ID. Keep
    // immutable application files and cookies, but never attach that new
    // authority to old serialized HTML or a capture still in flight.
    this.epoch++;
    this.db.prepare('DELETE FROM resources WHERE url=?').run(this.root);
    this.db.exec("DELETE FROM metadata WHERE key IN ('prepared','authority');");
  }
  cached(path) { const row = this.db.prepare('SELECT body FROM resources WHERE url=?').get(path); return row ? this.decode(row.body) : null; }
  response(path) { const value = this.cached(path); return value ? new Response(Buffer.from(value.body, 'base64'), { headers: value.headers }) : null; }
  printReadiness(scope) {
    const prepared = this.meta('prepared');
    const ready = typeof scope === 'string' && this.meta('scope') === scope && prepared?.scope === scope && prepared.localCommands === true && Boolean(this.cached(ROOT));
    return { ready, scope: ready ? scope : '', localCommands: ready };
  }
  prepare(scope, assets = [], displayPath) {
    const epoch = this.epoch;
    const task = this.pending.catch(() => {}).then(() => this.capture(scope, assets, displayPath, epoch));
    this.pending = task;
    return task;
  }
  prepareUpdate(scope, deploymentId) {
    const epoch=this.epoch;
    const task=this.pending.catch(()=>{}).then(async()=>{
      if(typeof scope!=="string"||scope!==this.meta('scope')||epoch!==this.epoch)throw Error('Open the current POS before updating.');
      const {stageWebGeneration}=require('./web-generation.cjs');
      const staged=await stageWebGeneration({origin:this.origin,deploymentId,fetcher:this.fetcher,cached:path=>this.cached(path)});
      if(epoch!==this.epoch||scope!==this.meta('scope'))throw Error('Workspace changed during update.');
      this.db.exec('BEGIN IMMEDIATE');
      try{
        const write=this.db.prepare('INSERT OR REPLACE INTO resources VALUES(?,?)');
        for(const [path,value]of staged.rows)write.run(path,this.encode(value));
        const rootHtml = Buffer.from(staged.rows.find(([path]) => path === ROOT)[1].body, 'base64').toString();
        this.setMeta('prepared',{scope,localCommands:localPrintCommands(rootHtml,scope),paths:{[ROOT]:Date.now()},deploymentId});
        this.db.exec('COMMIT');
      }catch(error){this.db.exec('ROLLBACK');throw error;}
      return {deploymentId};
    });
    this.pending=task;return task;
  }
  async capture(scope, assets, displayPath, epoch) {
    if (typeof scope !== 'string' || !scope || scope.length > 512 || epoch !== this.epoch) return;
    if (this.meta('scope') && this.meta('scope') !== scope) { this.lock(); epoch = this.epoch; }
    let path = this.root;
    if (displayPath) {
      const url = new URL(displayPath, this.origin);
      if (url.origin !== this.origin || url.pathname !== '/pos/customer-display' || !url.searchParams.get('token')) throw Error('Invalid screen');
      path = url.pathname + url.search;
      if (!this.cached(ROOT)) await this.capture(scope, assets, undefined, epoch);
      if (!this.cached(ROOT) || epoch !== this.epoch) return;
    }
    const fetch = url => this.fetcher(new Request(new URL(url, this.origin), { headers: { Accept: url === path ? 'text/html' : '*/*' }, credentials: 'include', cache: url === path ? 'no-store' : 'default', signal: AbortSignal.timeout(20000) }));
    const prepared=this.meta('prepared');
    const renew=prepared?.scope!==scope || !this.cached(path) || Date.now()-(prepared?.paths?.[path] ?? 0)>=300000;
    let response,html='';
    if(renew){
      response=await fetch(path);
      if(!response.ok)throw Error('Workspace unavailable');
      html=await response.text();
      if(!html.includes(path===this.root?this.marker:'data-customer-display-shell')){
        if(path===this.root && epoch===this.epoch)this.lock();
        return;
      }
    }
    const urls = new Set();
    for (const value of [...(html.match(/\/_next\/static\/[^"\s<>\\]+/g) || []), ...assets]) {
      const url = new URL(value.replaceAll('&amp;', '&'), this.origin);
      if (url.origin === this.origin && url.pathname.startsWith('/_next/static/')) urls.add(url.pathname + url.search);
    }
    const pack = (body, headers) => ({ body: Buffer.from(body).toString('base64'), headers: { 'content-type': headers.get('content-type') || 'application/octet-stream', ...(headers.get('content-security-policy') ? { 'content-security-policy': headers.get('content-security-policy') } : {}) } });
    const rows = renew ? [[path, pack(html, response.headers)]] : [];
    // Bounded concurrency avoids starving POS traffic while preparing the app.
    const list = [...urls];
    for (let i = 0; i < list.length; i += 6) await Promise.all(list.slice(i, i + 6).map(async url => {
      if(this.cached(url))return;
      const asset = await fetch(url);
      if (!asset.ok) throw Error('App file unavailable');
      rows.push([url, pack(await asset.arrayBuffer(), asset.headers)]);
    }));
    if (epoch !== this.epoch) return;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const write = this.db.prepare('INSERT OR REPLACE INTO resources VALUES(?,?)');
      for (const [url, value] of rows) write.run(url, this.encode(value));
      this.setMeta('scope', scope);
      if(renew)this.setMeta('prepared',{scope,localCommands:path===ROOT?localPrintCommands(html,scope):prepared?.scope===scope&&prepared.localCommands===true,paths:{...(prepared?.scope===scope?prepared.paths:{}),[path]:Date.now()}});
      this.db.exec('COMMIT');
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  async handle(request) {
    const url = new URL(request.url);
    if (request.method !== 'GET' || url.origin !== this.origin) return this.fetcher(request);
    const path = url.pathname + url.search;
    const asset = url.pathname.startsWith('/_next/static/');
    const html = request.headers.get('accept')?.includes('text/html');
    const root = html && (url.pathname === this.root || !this.screenOnly && url.pathname.startsWith(ROOT + '/') && url.pathname !== '/pos/portable/display');
    const display = !this.screenOnly && html && url.pathname === '/pos/customer-display';
    if (!asset && !root && !display) return this.fetcher(request);
    // A locked native customer window must not receive an older serialized
    // receipt while its client guard is still hydrating (online or offline).
    if (this.screenOnly && root && this.authorized && !await this.authorized(this.meta('scope'), this.meta('authority'))) {
      return new Response(this.blockedDocument?.() || '<!doctype html><html><body><main>Welcome. Please wait for staff to open the POS.</main></body></html>', { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'" } });
    }
    // Hashed application files are immutable and safe to serve locally.
    if (asset) { const cached = this.response(path); if (cached) return cached; }
    // Only a complete, exact native authority may open the bare installed
    // shell locally first. PIN/handoff/query routes always reach the server.
    if (root && path === this.root && this.authorized && await this.authorized(this.meta('scope'), this.meta('authority'))) {
      const local = this.response(this.root); if (local) return local;
    }
    try {
      const response = await this.fetcher(new Request(request, { signal: AbortSignal.timeout(this.cached(root ? this.root : path) ? 4000 : 30000) }));
      if (response.status >= 500) throw Error('Server unavailable');
      if (root && response.ok && !(await response.clone().text()).includes(this.marker)) this.lock();
      return response;
    } catch (error) {
      if (root && path !== this.root && this.cached(this.root)) return Response.redirect(this.origin + this.root);
      const cached = this.response(root ? this.root : path);
      if (cached) return cached;
      throw error;
    }
  }
  close() { this.epoch++; this.db.close(); }
}
module.exports = { OfflineShell };

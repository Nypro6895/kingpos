'use strict';
const { createHash, createHmac, randomBytes, randomUUID } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { join } = require('node:path');
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const PATH = '/api/pos/portable/native-customer';
function validAuthority(value) {
  const parts = value?.scope?.split(':');
  return parts?.length === 2 && parts.every(part => UUID.test(part)) && UUID.test(value.generation);
}
function assertNativeWorkspace(state, scope) {
  if (state?.locked !== false || !validAuthority(state.authority) || scope !== state.authority.scope) throw Error('Unlock this POS ID before opening its saved work.');
}
function assertNativeStorage(state, key, method) {
  assertNativeWorkspace(state, state?.authority?.scope);
  const prefix = typeof key === 'string' && key.match(/^kingpos:(?:portable-draft:v1:|parked-tickets:v1:|closed-ticket-edits:v1:|report-inputs:|offline-staff:)/)?.[0];
  if (!prefix) throw Error('Invalid POS storage key.');
  const suffix = key.slice(prefix.length), scope = state.authority.scope;
  if (suffix === scope || suffix.startsWith(scope + ':')) return;
  // Explicitly server-authorized legacy drafts may be read for this ID's
  // recovery. They remain immutable sources, never cross-ID writable slots.
  const salon = scope.split(':')[0];
  if (method === 'get' && prefix === 'kingpos:portable-draft:v1:' && state.legacyTokens?.some(token => suffix.startsWith(salon + ':' + token + ':'))) return;
  throw Error('This saved work belongs to another POS ID.');
}
function nativeProof(origin, body, secret) {
  return createHmac('sha256', secret).update('reylumi-native-customer:v1\n' + origin + '\n' + PATH + '\n' + body).digest('hex');
}
class NativeSessionStore {
  constructor(directory, codec) {
    this.codec = codec; this.db = new DatabaseSync(join(directory, 'native-session.sqlite'));
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS state(id INTEGER PRIMARY KEY CHECK(id=1),body BLOB NOT NULL)');
  }
  read() { const row = this.db.prepare('SELECT body FROM state WHERE id=1').get(); return row ? JSON.parse(this.codec.decryptString(Buffer.from(row.body))) : null; }
  write(value) { this.db.prepare('INSERT OR REPLACE INTO state VALUES(1,?)').run(this.codec.encryptString(JSON.stringify(value))); }
  close() { this.db.close(); }
}
/** Only main-process code owns credentials. The customer renderer receives an
 * explicit, non-sensitive screen state and an isolated Customer cookie. */
class NativeCustomerSession {
  constructor(options) {
    this.options = options; this.origin = options.origin;
    this.state = options.store.read() || { locked: true, grants: {} };
    this.pending = Promise.resolve(); this.flushing = false;
  }
  serial(action) { const task = this.pending.catch(() => {}).then(action); this.pending = task; return task; }
  publicState() { return { locked: this.state.locked !== false, scope: this.state.authority?.scope ?? null, generation: this.state.authority?.generation ?? null,
    customer: this.state.customer ? { workstationId: this.state.customer.workstationId, generation: this.state.customer.generation, salonId: this.state.customer.salonId } : null,
    exitPending: Boolean(this.state.exit) }; }
  persist() { this.options.store.write(this.state); this.options.changed?.(this.publicState()); }
  async snapshot() {
    const cookies = await this.options.cookies();
    const map = Object.fromEntries(cookies.map(cookie => [cookie.name, cookie.value]));
    const secret = map['reylumi-portable-device-secret'];
    if (!/^[a-f0-9]{64}$/.test(secret ?? '')) throw Error('Sign in on this POS before opening its customer screen.');
    // No Owner or unrelated cookies are copied into this dedicated transport.
    const allowed = ['kingpos-portable-pos-key-id', 'kingpos-portable-pos-session', 'kingpos-workspace-device', 'reylumi-portable-device-secret', 'reylumi-portable-workstation', 'kingpos-portable-local-lock'];
    return { secret, cookie: allowed.filter(name => map[name]).map(name => name + '=' + map[name]).join('; '), locked: map['kingpos-portable-local-lock'] === '1' };
  }
  async request(action, authority, extra = {}, snapshot) {
    const credentials = snapshot || await this.snapshot();
    const body = JSON.stringify({ action, scope: authority.scope, generation: authority.generation, requestId: extra.requestId || randomUUID(), at: Date.now(), ...extra });
    const response = await this.options.fetch(this.origin + PATH, { method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json', Origin: this.origin, Cookie: credentials.cookie,
      'X-Reylumi-Native-Proof': nativeProof(this.origin, body, credentials.secret) }, body, signal: AbortSignal.timeout(12000) });
    const result = await response.json();
    if (!response.ok) throw Object.assign(Error(result.error || 'Connect to finish preparing this customer screen.'), { status: response.status });
    return result;
  }
  admit(authority) { return this.serial(async () => {
    if (!validAuthority(authority)) throw Error('Confirm the current POS session.');
    const snapshot = await this.snapshot();
    if (snapshot.locked) throw Object.assign(Error('Enter the POS passcode to continue.'), { status: 401 });
    const fingerprint = createHash('sha256').update(snapshot.cookie).digest('hex');
    const same = this.state.authority?.scope === authority.scope && this.state.authority?.generation === authority.generation;
    if (same && !this.state.locked && this.state.cookieFingerprint === fingerprint && !this.state.exit) {
      // A complete installed, locally admitted generation opens immediately.
      // A definitive background denial fences only that unchanged generation.
      void this.request('check', authority, {}, snapshot).catch(error => {
        if ([401,403,409,426].includes(error.status) && this.state.authority?.scope === authority.scope && this.state.authority?.generation === authority.generation && this.state.cookieFingerprint === fingerprint) { this.state.locked = true; this.persist(); }
      });
      return this.publicState();
    }
    await this.flushExit();
    let admission;
    try { admission = await this.request('check', authority, {}, snapshot); }
    catch (error) {
      if (!same || this.state.locked || [401,403,409,426].includes(error.status)) {
        this.state.locked = true; this.persist();
        throw error;
      }
      return this.publicState(); // Existing admitted offline generation only.
    }
    const changed = this.state.authority?.scope !== authority.scope;
    if (changed) { this.state.locked = true; this.state.customer = null; this.persist(); await this.options.clearCustomer(); }
    this.state.authority = { scope: authority.scope, generation: authority.generation }; this.state.legacyTokens = admission?.legacyTokens ?? []; this.state.cookieFingerprint = fingerprint; this.state.locked = false; this.persist();
    return this.publicState();
  }); }
  customer() { return this.serial(async () => {
    const authority = this.state.authority;
    if (!validAuthority(authority) || this.state.locked) throw Error('Sign in on the POS first.');
    const key = authority.scope.split(':')[1];
    const grant = this.state.grants[key] ||= { requestId: randomUUID(), secret: randomBytes(32).toString('hex') };
    this.persist();
    let result;
    try {
      result = await this.request('enroll', authority, { requestId: grant.requestId, customerSecret: grant.secret });
      if (result.kind === 'transfer_required') {
        if (!await this.options.confirmTransfer(result)) throw Error('The existing customer screen stays connected.');
        result = await this.request('enroll', authority, { requestId: grant.requestId, customerSecret: grant.secret, expectedConnection: result.connectionId, expectedGeneration: result.generation });
      }
    } catch (error) {
      if ([401,403].includes(error.status)) {
        delete this.state.grants[key]; this.state.customer = null; this.persist(); await this.options.clearCustomer();
      }
      if (!this.state.customer || this.state.customer.scope !== authority.scope || [401,403,409,426].includes(error.status)) throw error;
      return this.publicState();
    }
    if (result.kind !== 'ready' || !UUID.test(result.workstationId) || !Number.isSafeInteger(result.generation) || result.salonId !== authority.scope.split(':')[0]) throw Error('The customer screen could not be confirmed.');
    await this.options.setCustomer(result.workstationId + '.' + grant.secret);
    this.state.customer = { scope: authority.scope, workstationId: result.workstationId, generation: result.generation, salonId: result.salonId }; this.persist();
    return this.publicState();
  }); }
  lock(authority) { return this.serial(async () => {
    if (!validAuthority(authority) || this.state.authority?.scope !== authority.scope || this.state.authority?.generation !== authority.generation) throw Error('This POS session changed.');
    const snapshot = await this.snapshot();
    // Commit denial + exact-generation exit before acknowledging logout. Local
    // drafts and the Customer enrollment are preserved even with no network.
    this.state.exit ||= { authority, snapshot, requestId: randomUUID() };
    this.state.locked = true; this.options.store.write(this.state);
    try { await this.options.lockCookie(); } finally { this.persist(); }
    void this.flushExit();
    return this.publicState();
  }); }
  async flushExit() {
    if (!this.state.exit || this.flushing) return;
    this.flushing = true; const exit = this.state.exit;
    try {
      await this.request('exit', exit.authority, { requestId: exit.requestId }, exit.snapshot);
      if (this.state.exit === exit) { delete this.state.exit; this.persist(); }
    } catch (error) {
      // A later PIN admission/Owner revocation already fenced this exact role.
      if ([401,403].includes(error.status) && this.state.exit === exit) { delete this.state.exit; this.persist(); }
    } finally { this.flushing = false; }
  }
}
function customerDisplayBounds(displays, mainBounds, preferredId, matching) {
  const current = matching(mainBounds);
  const preferred = displays.find(display => String(display.id) === String(preferredId) && display.id !== current.id);
  const display = preferred || displays.find(item => item.id !== current.id) || current;
  return { displayId: display.id, secondary: display.id !== current.id, bounds: { ...display.workArea } };
}
module.exports = { NativeCustomerSession, NativeSessionStore, nativeProof, validAuthority, customerDisplayBounds, assertNativeWorkspace, assertNativeStorage };

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';

const ts = createRequire(import.meta.url)('typescript');
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
function moduleFrom(file, dependencies = {}) {
  const code = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  vm.runInNewContext(code, { exports, FormData, require: name => {
    assert.ok(Object.hasOwn(dependencies, name), `Unexpected dependency ${name}`);
    return dependencies[name];
  }});
  return exports;
}

const drafts = moduleFrom('app/salon-setup/info-draft.ts');
test('unknown creation and partial save recover the same pinned account, request key and salon after reload', () => {
  const values = { ...drafts.EMPTY_SALON_INFO, name: 'Saved draft', owner_is_staff: true, business_description: 'Contact details still need saving.' };
  const unknown = JSON.stringify({ version: 1, accountId: id(1), requestKey: id(2), values, uncertain: true });
  const recovered = drafts.parseSalonInfoDraft(unknown, id(1));
  assert.equal(recovered.requestKey, id(2)); assert.equal(recovered.uncertain, true);
  const partial = drafts.parseSalonInfoDraft(JSON.stringify({ ...recovered, createdSalonId: id(3), uncertain: false }), id(1));
  assert.equal(partial.createdSalonId, id(3)); assert.equal(partial.requestKey, id(2));
  assert.equal(drafts.salonInfoForm(partial.values).get('owner_is_staff'), 'yes');
  assert.equal(drafts.salonInfoForm(partial.values).get('business_description'), values.business_description);
});

test('account changes, malformed stored data and invalid identifiers cannot reuse a different creation draft', () => {
  const source = { version: 1, accountId: id(1), requestKey: id(2), values: { ...drafts.EMPTY_SALON_INFO } };
  assert.equal(drafts.parseSalonInfoDraft(JSON.stringify(source), id(4)), null);
  for (const patch of [{ requestKey: 'another-key' }, { createdSalonId: '//outside' }, { values: { ...source.values, name: {} } }, { version: 2 }]) {
    assert.equal(drafts.parseSalonInfoDraft(JSON.stringify({ ...source, ...patch }), id(1)), null);
  }
  assert.equal(drafts.parseSalonInfoDraft('{broken', id(1)), null);
});

test('legacy recovery only reads the exact authenticated scope; unscoped and other viewers remain untouched', () => {
  const values = new Map([
    ['unrelated-draft', '{"name":"Keep me"}'],
    ['business-create-draft', JSON.stringify({ name: 'Previous web salon', owner_is_staff: 'yes', address_line1: '10 Main' })],
    ['reylumi:salon-create:v3:current-scope', JSON.stringify({ name: 'Current native salon', owner_is_staff: 'no' })],
    ['reylumi:salon-create:v3:other-viewer', JSON.stringify({ name: 'Other viewer native salon', owner_is_staff: 'yes' })],
    [`${drafts.SALON_INFO_DRAFT_PREFIX}account:${id(1)}`, '{}'],
  ]);
  const storage = { get length() { return values.size; }, key: index => [...values.keys()][index] ?? null,
    getItem: key => values.get(key) ?? null, removeItem: key => values.delete(key) };
  const recovered = drafts.previousSalonInfoDrafts(storage, 'v3:current-scope');
  assert.equal(recovered.length, 1); assert.equal(recovered[0].values.name, 'Current native salon');
  assert.equal(recovered[0].values.owner_is_staff, false);
  assert.equal(drafts.previousSalonInfoDrafts(storage, null).length, 0);
  assert.equal(values.size, 5, 'reading recovery choices must not delete drafts');
  drafts.clearSalonInfoDrafts(storage);
  assert.deepEqual([...values.keys()], ['unrelated-draft', 'business-create-draft', 'reylumi:salon-create:v3:current-scope', 'reylumi:salon-create:v3:other-viewer']);
});

function claimFixture({ signedIn = true, mode = 'phone', rpcError = null, managed = false, owner = managed } = {}) {
  const calls = [];
  const user = { id: id(1), status: 'active' };
  const rpc = async (name, args) => {
    calls.push({ name, args });
    if (rpcError) return { data: null, error: rpcError };
    if (name === 'get_public_salon_profile') return { data: [{ salon_name: 'Public salon', phone: '+15550123', address_line1: '10 Main', city: 'Madison', state: 'WI', cover_path: 'public-cover' }] };
    if (name === 'get_business_claim_mode') return { data: mode };
    if (name === 'get_business_claim_requests') return { data: [
      { id: id(7), applicant_user_id: id(9), status: 'waiting', support_reason: 'Private other applicant evidence' },
      { id: id(8), applicant_user_id: user.id, status: 'otp_pending', channel: 'sms', provider_sid: 'private-sid', expires_at: 'private-expiry', attachments: [{ path: 'private-document' }], support_report_id: id(6) },
    ] };
    throw new Error(`Unexpected RPC ${name}`);
  };
  const deps = {
    '@supabase/supabase-js': { createClient: () => { throw new Error('Read must not use service credentials'); } },
    'node:crypto': { randomUUID: () => id(11) },
    'next/cache': { revalidatePath: () => { throw new Error('Read must not mutate cache'); } },
    '@/lib/business-claim-diagnostics': { withBusinessClaimLookupDiagnostics: (_, work) => work() },
    '@/lib/supabase/server': { createAuthenticatedSupabaseServerClient: async () => ({ rpc }) },
    '@/lib/users/current-user': { getCurrentKingUser: async () => signedIn ? user : null },
    '@/lib/settings-target-context': { resolveSettingsTarget: async salonId => ({currentSalon:{id:salonId,status:'active'},currentMembership:{owner}}) },
    '@/lib/current-context': { isOwnerMembership: membership => membership?.owner === true, getCurrentBusinessContext: async () => ({ workspaceOptions: managed ? [{ salonId: id(3), salonMode: 'manage' }] : [] }), setCurrentManageSalonCookie: () => { throw new Error('Read must not switch workspace'); } },
    '@/lib/salon-profile': { getSalonProfileMediaUrl: path => path ? `https://example.test/${path}` : null },
    '@/lib/business-claim-provider': { businessClaimMessagingReady: async () => true, businessClaimDeliveryMethods: async () => ({ sms: true, call: false }) },
    '@/lib/platform-admin/auth': {}, '@/lib/platform-admin/permissions': {},
  };
  return { api: moduleFrom('app/claim/actions.ts', deps), calls };
}

test('claim setup read returns the current applicant state and public identity without challenge or evidence secrets', async () => {
  const fixture = claimFixture();
  const result = await fixture.api.loadSalonSetupClaim(id(3));
  assert.equal(result.salon.name, 'Public salon'); assert.equal(result.mode, 'phone');
  assert.equal(result.request.id, id(8)); assert.equal(result.request.status, 'otp_pending');
  assert.equal(result.canManage, false); assert.equal(result.deliveryMethods.call, false);
  const serialized = JSON.stringify(result);
  for (const privateValue of ['private-sid', 'private-expiry', 'private-document', 'Private other applicant evidence']) assert.ok(!serialized.includes(privateValue));
  assert.deepEqual(fixture.calls.map(call => call.name).sort(), ['get_business_claim_mode', 'get_business_claim_requests', 'get_public_salon_profile'].sort());
});

test('claim setup read fails closed for signed-out, unavailable and failed reads; current access remains separate from approval', async () => {
  await assert.rejects(claimFixture({ signedIn: false }).api.loadSalonSetupClaim(id(3)), /sign in/i);
  await assert.rejects(claimFixture({ mode: 'unavailable' }).api.loadSalonSetupClaim(id(3)), /not available/i);
  await assert.rejects(claimFixture({ rpcError: { message: 'down' } }).api.loadSalonSetupClaim(id(3)), /temporarily unavailable/i);
  const managed = await claimFixture({ managed: true, mode: 'support' }).api.loadSalonSetupClaim(id(3));
  assert.equal((await claimFixture({ managed: true, owner: false }).api.loadSalonSetupClaim(id(3))).canManage, false);
  assert.equal(managed.canManage, true); assert.equal(managed.mode, 'support');
});

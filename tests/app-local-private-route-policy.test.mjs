import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { generateAppLocalInventory } from '../scripts/generate-app-local-routes.mjs';

const inventory = await generateAppLocalInventory();
const source = readFileSync(new URL('../lib/app-local-route-policy.ts', import.meta.url), 'utf8');
const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
const module = { exports: {} };
vm.runInNewContext(`(function(require,module,exports){${code}\n})`, { URL, Set })(specifier => {
  assert.equal(specifier, './app-local-route-inventory.generated.json');
  return inventory;
}, module, module.exports);
const { getAppLocalRoutePolicy, canRetainAppLocalRead } = module.exports;
const plain = value => JSON.parse(JSON.stringify(value));

test('personal tax documents remain authenticated HTTPS-only with no retained document authority', () => {
  const policy = getAppLocalRoutePolicy('/account/tax-documents');
  assert.equal(policy.classification, 'sensitive-writes');
  assert.equal(policy.scope, 'none');
  assert.equal(policy.renderStrategy, 'online-only');
  assert.equal(policy.rendererId, null);
  assert.deepEqual(plain(policy.roles), ['customer', 'owner', 'staff']);
  assert.deepEqual(plain(policy.readResources), []);
  assert.equal(policy.data.policy, 'online-only');
  assert.equal(policy.data.requiresFreshServerAuthorityForWrites, true);
  assert.equal(canRetainAppLocalRead(policy), false);
});

test('recovery tokens, Gift management and separate Tax/developer pages cannot acquire a local snapshot', () => {
  for (const href of ['/account-recovery/verify-contact?token=sample', '/gift-cards/manage', '/market/payroll-data', '/payroll/tax-company/workspace', '/tax/invite/sample', '/developer-platform/guide/recovery', '/pos/portable/display']) {
    const policy = getAppLocalRoutePolicy(href);
    assert.ok(policy, href);
    assert.equal(policy.scope, 'none', href);
    assert.equal(policy.rendererId, null, href);
    assert.equal(canRetainAppLocalRead(policy), false, href);
  }
  assert.deepEqual(plain(getAppLocalRoutePolicy('/gift-cards/manage').roles), ['owner']);
  assert.deepEqual(plain(getAppLocalRoutePolicy('/tax').roles), []);
  assert.deepEqual(plain(getAppLocalRoutePolicy('/developer-platform').roles), []);
});

test('the reviewed Owner Attention policy and existing personal renderers keep their scoped roles', () => {
  const attention = getAppLocalRoutePolicy('/staff/today/attention');
  assert.equal(attention.rendererId, 'owner.attention');
  assert.equal(attention.scope, 'workspace');
  assert.deepEqual(plain(attention.roles), ['owner']);
  assert.deepEqual(plain(attention.readResources), ['page.owner-attention']);
  for (const [href, renderer] of [['/beauty/library', 'personal.beauty'], ['/rewards', 'personal.rewards']]) {
    const policy = getAppLocalRoutePolicy(href);
    assert.equal(policy.rendererId, renderer);
    assert.equal(policy.scope, 'viewer');
    assert.equal(policy.roles.includes('guest'), false);
  }
});

test('unreviewed, foreign and secret-bearing routes cannot borrow local page retention', () => {
  for (const href of ['/new-unreviewed-private-page', 'https://other.invalid/account/tax-documents', '/account%2ftax-documents']) {
    assert.equal(getAppLocalRoutePolicy(href), null, href);
  }
  const policy = getAppLocalRoutePolicy('/beauty/library?token=sample');
  assert.equal(policy.scope, 'none');
  assert.equal(canRetainAppLocalRead(policy), false);
});

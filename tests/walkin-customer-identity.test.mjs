import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';

const compiled = await build({ entryPoints: ['lib/customer-identity.ts'], bundle: true, write: false, platform: 'node', format: 'esm' });
const { isAnonymousWalkInCustomer, getCustomerDisplayName, WALK_IN_CUSTOMER_NAME } = await import(
  `data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString('base64')}`,
);

test('legacy anonymous labels describe one generic value', () => {
  for (const name of [null, '', '  ', 'Walk-in Customer', 'walk in', 'Walkin', 'Walking', 'Walking Customer', 'Guest', 'Guest Customer', 'Anonymous']) {
    const customer = { name, phone: null, email: null, customer_user_id: null };
    assert.equal(isAnonymousWalkInCustomer(customer), true, String(name));
    assert.equal(getCustomerDisplayName(customer), WALK_IN_CUSTOMER_NAME, String(name));
  }
});

test('a real name remains a customer without phone, appointment or check-in', () => {
  for (const name of ['Quỳnh Trâm', 'Trisha mathews', '王小明', '김민수', 'أحمد', 'Émilie', '😊', 'Walk-in guest Alice']) {
    assert.equal(isAnonymousWalkInCustomer({ name }), false, name);
    assert.equal(getCustomerDisplayName({ name }), name);
  }
});

test('contact or a linked account preserves generic-looking personal names', () => {
  for (const name of ['Guest', 'Walking', 'Walk-in Customer', 'Anonymous']) {
    for (const identity of [{ phone: '+12025550142' }, { email: 'guest@example.invalid' }, { customer_user_id: 'linked-user' }]) {
      const customer = { name, ...identity };
      assert.equal(isAnonymousWalkInCustomer(customer), false, JSON.stringify(customer));
      assert.equal(getCustomerDisplayName(customer), name);
    }
  }
  assert.equal(isAnonymousWalkInCustomer({ name: 'Guest', phone: ' ', email: '\t' }), true);
});

test('generic entries are excluded without combining independent named records', () => {
  const customers = [
    { id: 'old-walkin-1', name: 'Walk-in Customer' },
    { id: 'old-walkin-2', name: 'Walking' },
    { id: 'trisha-1', name: 'Trisha' },
    { id: 'trisha-2', name: 'Trisha' },
    { id: 'known-guest', name: 'Guest', customer_user_id: 'account' },
  ];
  assert.deepEqual(customers.filter(customer => !isAnonymousWalkInCustomer(customer)).map(customer => customer.id),
    ['trisha-1', 'trisha-2', 'known-guest']);
  assert.equal(getCustomerDisplayName(null), WALK_IN_CUSTOMER_NAME);
  assert.equal(getCustomerDisplayName(undefined, 'Customer'), 'Customer');
});

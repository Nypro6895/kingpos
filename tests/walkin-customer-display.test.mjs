import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

async function bundled(path) {
  const { outputFiles } = await build({ entryPoints: [path], bundle: true, write: false, platform: 'node', format: 'esm' });
  return import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].text).toString('base64'));
}
const { buildTicketReceipt } = await bundled('lib/pos-ticket-receipt.ts');
const { calculateTicketTotals } = await bundled('lib/pos-ticket-calculations.ts');
const { buildDailyReportOverview } = await bundled('lib/daily-report-overview-model.ts');

function ticket(id = 'ticket-1', customer = null) {
  return {
    id, ticket_number: id, customer_id: customer ? 'customer-' + id : null, customer,
    status: 'closed', opened_at: '2026-12-09T18:00:00Z', created_at: '2026-12-09T18:00:00Z', closed_at: '2026-12-09T19:00:00Z',
    discount_type: 'fixed_amount', discount_value: 0, tax_rate: 0, tip_type: 'fixed_amount', tip_value: 0,
    ticket_items: [{ id: 'item-' + id, service_name_snapshot: 'Manicure', assigned_staff_id: null, line_total: 65, is_removed: false, turn_parts: [] }],
    payments: [{ amount: 65, payment_method: 'cash', created_at: '2026-12-09T19:00:00Z' }],
  };
}
function receipt(customer) {
  const source = ticket();
  const totals = calculateTicketTotals({ items: source.ticket_items, payments: source.payments });
  return buildTicketReceipt({ customer, items: [], payments: source.payments, salon: { name: 'QA Salon', phone: null }, ticket: source, totals });
}

test('saved receipt uses one anonymous display label and preserves contact, linked and named customers', () => {
  for (const customer of [null, { name: 'Guest', phone: null, email: null, customer_user_id: null }, { name: 'Walking', phone: null, email: null, customer_user_id: null }]) {
    const out = receipt(customer);
    assert.equal(out.header.customer_name, 'Walk-in Customer');
    assert.equal(out.totals.grand_total, 65);
    assert.equal(out.totals.paid, 65);
  }
  for (const customer of [{ name: 'Guest', phone: '2025550101' }, { name: 'Anonymous', email: 'qa@example.test' }, { name: 'Guest', customer_user_id: 'linked-account' }, { name: 'Kim', phone: null, email: null, customer_user_id: null }]) {
    assert.equal(receipt(customer).header.customer_name, customer.name);
  }
});

test('daily report keeps independent anonymous tickets and all visit events while avoiding repeated anonymous names on a shared ticket', () => {
  const input = {
    date: '2026-12-09', timeZone: 'America/Chicago', workdays: [], report: { staffRows: [] },
    tickets: [ticket('ticket-1', { name: 'Guest' }), ticket('ticket-2')],
    visits: [
      { id: 'visit-1', customer_id: 'legacy-1', checked_in_at: '2026-12-09T18:00:00Z', ticket_id: 'ticket-1', status: 'completed', customer: { name: 'Guest', phone: null, email: null, customer_user_id: null }, requested: [] },
      { id: 'visit-2', customer_id: 'legacy-2', checked_in_at: '2026-12-09T18:01:00Z', ticket_id: 'ticket-1', status: 'completed', customer: { name: 'Anonymous', phone: null, email: null, customer_user_id: null }, requested: [] },
    ],
  };
  const before = structuredClone(input);
  const out = buildDailyReportOverview(input);
  assert.equal(out.checkInCount, 2);
  assert.equal(out.submittedCount, 2);
  assert.equal(out.visits.length, 2);
  assert.deepEqual(out.visits.map(row => row.customerName), ['Walk-in Customer', 'Walk-in Customer']);
  assert.deepEqual(out.visits.map(row => row.amount), [65, 65]);
  assert.deepEqual(input, before);
});

test('daily report preserves linked/contact generic names and multi-customer history by recorded ticket relation', () => {
  const linked = { name: 'Guest', customer_user_id: 'account-1' };
  const named = { name: 'Kim' };
  const out = buildDailyReportOverview({
    date: '2026-12-09', timeZone: 'America/Chicago', workdays: [], report: { staffRows: [] },
    tickets: [ticket('ticket-1', linked)],
    visits: [
      { id: 'visit-1', customer_id: 'customer-1', checked_in_at: '2026-12-09T18:00:00Z', ticket_id: 'ticket-1', status: 'completed', customer: linked, requested: [] },
      { id: 'visit-2', customer_id: 'customer-2', checked_in_at: '2026-12-09T18:01:00Z', ticket_id: 'ticket-1', status: 'completed', customer: named, requested: [] },
      { id: 'visit-3', customer_id: 'customer-3', checked_in_at: '2026-12-09T18:02:00Z', ticket_id: 'ticket-1', status: 'completed', customer: null, requested: [] },
    ],
  });
  assert.equal(out.visits.length, 1);
  assert.equal(out.visits[0].customerName, 'Guest / Kim');
  assert.equal(out.visits[0].amount, 65);
  assert.equal(out.checkInCount, 3);
  assert.equal(out.submittedCount, 1);
});


// Render the production component. Only the translation boundary is replaced;
// identity classification, branches and styling come from the actual TSX source.
const customerNameBundle = await build({
  entryPoints: ['components/customer-name.tsx'], bundle: true, write: false,
  platform: 'node', format: 'cjs', jsx: 'automatic', external: ['react', 'react/jsx-runtime'],
  plugins: [{
    name: 'identity-render-without-language-context',
    setup(build) {
      build.onResolve({ filter: /^@\/components\/workspace-language$/ }, () => ({ path: 'workspace-text', namespace: 'identity-test' }));
      build.onLoad({ filter: /.*/, namespace: 'identity-test' }, () => ({ contents: 'export function WorkspaceText({text}) { return text; }', loader: 'js' }));
    },
  }],
});
const renderedModule = { exports: {} };
new Function('require', 'module', 'exports', customerNameBundle.outputFiles[0].text)(createRequire(import.meta.url), renderedModule, renderedModule.exports);
const { CustomerName } = renderedModule.exports;
const renderName = props => renderToStaticMarkup(createElement(CustomerName, props));

test('production CustomerName component reads whole identity names and preserves ambiguous name-only snapshots', () => {
  assert.equal(renderName({ customer: { name: 'Kim' } }), 'Kim');
  assert.equal(renderName({ customer: { name: 'Guest', phone: '2025550101' } }), 'Guest');
  assert.equal(renderName({ customer: { name: 'Anonymous', customer_user_id: 'linked-account' } }), 'Anonymous');
  assert.equal(renderName({ name: 'Guest' }), 'Guest');
  assert.equal(renderName({ name: 'Anonymous' }), 'Anonymous');
  for (const props of [
    { customer: { name: 'Guest', phone: null, email: null, customer_user_id: null } },
    { customer: null },
    { name: '', fallback: 'Walk-in' },
    { name: null, fallback: 'Walk-in customer' },
    { name: 'Walk-in' },
  ]) {
    const html = renderName(props);
    assert.match(html, />Walk-in Customer<\/span>$/);
    assert.match(html, /font-normal text-zinc-500/);
  }
});

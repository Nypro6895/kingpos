import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

async function bundled(entry) {
  const { outputFiles } = await build({
    entryPoints: ['lib/' + entry + '.ts'], bundle: true, write: false, platform: 'node', format: 'esm',
  });
  return import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].text).toString('base64'));
}
const { calculateTicketTotals } = await bundled('pos-ticket-calculations');
const { parsePosAmountInput } = await bundled('pos-desk-amounts');
const { portableTicketPrintReceipt } = await bundled('portable-receipt-print');

test('Portable input and preview agree with canonical PostgreSQL pricing for 133,007 discount cases', async t => {
  const pg = new PGlite();
  t.after(() => pg.close());
  const source = readFileSync('supabase/migrations/202608160001_portable_receipt_staff_earnings.sql','utf8');
  const start = source.indexOf("discount_type := case");
  const stop = source.indexOf("if payment_total <= 0",start);
  assert.ok(start >= 0 && stop > start);
  await pg.exec(`create function pricing(subtotal numeric, p_receipt jsonb)
    returns table(discount_amount numeric,payment_total numeric) language plpgsql as $$
    declare discount_type text; discount_value numeric; tip_amount numeric;
    begin ${source.slice(start,stop)} return next; end $$;`);
  for (const rate of [5,10,15,18,20,25,30]) {
    const { rows } = await pg.query(`select c, (discount_amount*100)::int as d, (payment_total*100)::int as p
      from generate_series(1000,20000) c cross join lateral pricing(c/100.0,$1::jsonb)`,
    [JSON.stringify({discountType:'percentage',discountValue:rate,tipAmount:0})]);
    assert.equal(rows.length,19001);
    for (const { c,d,p } of rows) {
      const amount = parsePosAmountInput((c/100).toFixed(2));
      assert.equal(amount.isValid,true);
      const preview = calculateTicketTotals({items:[{line_total:amount.total}],discountType:'percentage',discountValue:rate});
      assert.equal(preview.discount_amount,d/100);
      assert.equal(preview.total,p/100);
    }
  }
});

test('discount, tax, tip and split payments round at their own storage and calculation steps', () => {
  const items = [{line_total:10},{line_total:4.5}];
  const discounted = calculateTicketTotals({items,discountType:'percentage',discountValue:14.995});
  assert.equal(discounted.discount_value,15);
  assert.equal(discounted.discount_amount,2.18);
  assert.equal(discounted.total,12.32);
  const tipped = calculateTicketTotals({items,tipType:'percentage',tipValue:15});
  assert.equal(tipped.tip_amount,2.18);
  const taxed = calculateTicketTotals({items,taxRate:15,tipType:'percentage',tipValue:25});
  assert.equal(taxed.tax_amount,2.18);
  assert.equal(taxed.tip_amount,4.17);
  assert.equal(taxed.total,20.85);
  const fractional = calculateTicketTotals({items:[{line_total:100}],taxRate:8.125,tipValue:10.075});
  assert.equal(fractional.tax_rate,8.125);
  assert.equal(fractional.tax_amount,8.13);
  assert.equal(fractional.tip_amount,10.08);
  assert.equal(fractional.total,118.21);
  const paid = calculateTicketTotals({items,discountValue:discounted.discount_amount+2.5,
    payments:[{amount:3.25},{amount:7.57},{amount:-1}]});
  assert.equal(paid.total,9.82);
  assert.equal(paid.remaining,0);
  assert.equal(calculateTicketTotals({items,discountType:'percentage',discountValue:140,tipValue:2}).total,2);
  assert.equal(calculateTicketTotals({items,payments:[{amount:15}]}).remaining,-.5);
  assert.equal(calculateTicketTotals({items:[{line_total:-10.075}]}).subtotal,-10.08);
  assert.ok(Number.isNaN(calculateTicketTotals({items:[{line_total:NaN}]}).total));
  assert.equal(calculateTicketTotals({items:[{line_total:9_000_000_000}],taxRate:8.125}).tax_amount,731_250_000);
});

test('saved Portable receipt uses captured totals, preserves Gift and refuses inconsistent reprints', () => {
  const createdAt='2026-12-25T12:00:00Z';
  const ticket={status:'closed',ticketNumber:'TEST',createdAt,openedAt:createdAt,closedAt:createdAt,
    items:[{lineTotal:14.5,serviceName:'Manicure',staffName:'A'}],discountType:'percentage',discountValue:15,
    taxRate:0,taxAmount:0,tipAmount:0,tipValue:0,subtotal:19.5,total:17.32,paid:17.32,remaining:0,
    financial_sources:{giftRedeemedCents:300,giftSales:[{last4:'1234',amountCents:500,paymentMethod:'cash',createdAt}],
      recordedPayments:[{amount:3,paymentMethod:'other',createdAt},{amount:9.32,paymentMethod:'credit_card',createdAt}]}};
  const receipt=portableTicketPrintReceipt(ticket,'Test');
  assert.equal(receipt.totals.grand_total,17.32);
  assert.equal(receipt.totals.discount,2.18);
  assert.equal(receipt.payments.find(row=>row.method==='Gift card').amount,3);
  assert.throws(()=>portableTicketPrintReceipt({...ticket,total:17.33},'Test'),/Reconnect/);
  assert.throws(()=>portableTicketPrintReceipt({...ticket,financial_sources:{}},'Test'),/Reconnect/);
});

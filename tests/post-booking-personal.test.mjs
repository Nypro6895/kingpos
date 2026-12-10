import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { renderToStaticMarkup } from 'react-dom/server';

test('Personal prioritizes the authorized saved appointment over the next appointment', async () => {
  const id = '00000000-0000-4000-8000-000000000123';
  const exact = { id, salon_timezone_snapshot: 'America/Chicago', start_at: '2099-10-03T14:00:00Z', salon: { displayName: 'Saved Salon' }, lines: [{ line_type: 'service', service_name_snapshot: 'Saved Manicure' }], status: 'confirmed' };
  const state = { selected: exact, selectedCalls: [], listCalls: 0 };
  globalThis.postBookingPersonalFixture = state;
  const stubs = {
    '@/lib/customer-bookings': 'export const getCustomerBookingDetail=async id=>{globalThis.postBookingPersonalFixture.selectedCalls.push(id);return {ok:true,data:globalThis.postBookingPersonalFixture.selected};};export const listCustomerBookings=async()=>{globalThis.postBookingPersonalFixture.listCalls++;return{ok:true,data:[]}};',
    'next/link': 'import React from"react";export default function Link({children,...props}){return React.createElement("a",props,children);}',
  };
  const built = await build({ entryPoints: ['app/beauty/beauty-appointment.tsx'], bundle: true, write: false, platform: 'node', format: 'esm', jsx: 'automatic', external: ['react', 'react/jsx-runtime'], plugins: [{ name: 'stub', setup(b) {
    b.onResolve({ filter: /^@\/|^next\// }, args => args.path in stubs ? { path: args.path, namespace: 'stub' } : undefined);
    b.onLoad({ filter: /.*/, namespace: 'stub' }, args => ({ contents: stubs[args.path], resolveDir: process.cwd() }));
  } }] });
  // An on-disk import keeps React externals in the same runtime as the renderer.
  const { writeFile, unlink, mkdir } = await import('node:fs/promises');
  await mkdir('artifacts/post-booking-account', { recursive: true });
  const file = 'artifacts/post-booking-account/personal-fixture.mjs';
  await writeFile(file, built.outputFiles[0].text);
  try {
    const { pathToFileURL } = await import('node:url');
    const { resolve } = await import('node:path');
    const { BeautyAppointment } = await import(pathToFileURL(resolve(file)).href);
    const selectedHtml = renderToStaticMarkup(await BeautyAppointment({ compact: true, bookingId: id }));
    assert.match(selectedHtml, /Appointment saved to your account/); assert.match(selectedHtml, /Saved Salon/); assert.match(selectedHtml, /Saved Manicure/); assert.equal(state.listCalls, 0); assert.deepEqual(state.selectedCalls, [id]);
    state.selected = null;
    const foreignHtml = renderToStaticMarkup(await BeautyAppointment({ compact: true, bookingId: 'foreign-fixture' }));
    assert.doesNotMatch(foreignHtml, /Saved Salon|Appointment saved to your account/); assert.equal(state.listCalls, 1);
  } finally { delete globalThis.postBookingPersonalFixture; await unlink(file); }
});

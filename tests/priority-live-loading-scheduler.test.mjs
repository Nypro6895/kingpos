import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSync } from 'esbuild';

// The real queue with controllable read transports. No network, writes or timers.
const module = { exports: {} };
new Function('module', 'exports', buildSync({ entryPoints: ['lib/read-priority-scheduler.ts'], bundle: true, write: false, platform: 'node', format: 'cjs' }).outputFiles[0].text)(module, module.exports);
const { createReadPriorityScheduler } = module.exports;
const turn = () => new Promise(resolve => setImmediate(resolve));
function fixture() {
  const queue = createReadPriorityScheduler(2), attempts = [], started = [];
  queue.setActiveScope('scope-a'); queue.setActiveRoute('/staff/today');
  const read = (key, options = {}) => queue.run({ scope: 'scope-a', key, route: '/staff/today', priority: 0, ...options,
    run(signal) { return new Promise((resolve, reject) => { const attempt = { key, signal, resolve, reject }; attempts.push(attempt); started.push(key); }); },
  });
  return { queue, attempts, started, read };
}

test('operational reads occupy the first two slots; slow details cannot hold their result', async () => {
  const f = fixture();
  const finance = f.read('financials', { priority: 30 });
  const extras = f.read('extras', { priority: 40 });
  const booking = f.read('bookings', { priority: 0 });
  const waiting = f.read('waiting', { priority: 1 });
  const background = f.read('off-route', { route: '/services', priority: 100, background: true });
  await turn(); assert.deepEqual(f.started, ['bookings', 'waiting']);
  f.attempts[0].resolve({ appointments: 1 });
  assert.deepEqual(await booking, { appointments: 1 });
  await turn(); assert.equal(f.started.length, 3); assert.equal(f.started[2], 'financials');
  assert.equal(f.queue.snapshot().filter(job => job.running).length, 2);
  assert.ok(!f.started.includes('off-route'));
  f.attempts[1].resolve({ clients: 2 }); await waiting; await turn();
  f.attempts.find(row => row.key === 'financials').resolve('finance');
  f.attempts.find(row => row.key === 'extras').resolve('extras');
  await Promise.all([finance, extras]); await turn();
  assert.equal(f.started.at(-1), 'off-route');
  f.attempts.at(-1).resolve('background'); await background;
  assert.deepEqual(f.queue.snapshot(), []);
});

test('selected route preempts speculative read even when its old transport ignores abort', async () => {
  const f = fixture();
  const speculative = f.read('book', { route: '/pos/book', priority: 100, background: true });
  await turn(); assert.deepEqual(f.started, ['book']);
  const abandoned = f.attempts[0];
  const current = f.read('today-bookings', { priority: 0 });
  await turn(); await turn();
  assert.equal(abandoned.signal.aborted, true);
  assert.deepEqual(f.started, ['book', 'today-bookings']);
  f.attempts[1].resolve('current'); assert.equal(await current, 'current'); await turn();
  assert.deepEqual(f.started, ['book', 'today-bookings', 'book']);
  abandoned.resolve('obsolete'); await turn();
  assert.equal(f.queue.snapshot().length, 1, 'old reply cannot settle the restarted attempt');
  f.attempts[2].resolve('new'); assert.equal(await speculative, 'new');
});

test('foreground consumer joins and promotes its exact speculative key without duplicate IO', async () => {
  const f = fixture();
  const speculative = f.read('book', { route: '/pos/book', priority: 100, background: true });
  await turn();
  f.queue.setActiveRoute('/pos/book');
  const foreground = f.read('book', { route: '/pos/book', priority: 0, background: false });
  await turn();
  assert.deepEqual(f.started, ['book']);
  assert.equal(f.queue.snapshot()[0].background, false);
  f.attempts[0].resolve('shared');
  assert.deepEqual(await Promise.all([speculative, foreground]), ['shared', 'shared']);
});

test('scope reset rejects active and queued reads and old ignored-abort replies stay withdrawn', async () => {
  const f = fixture();
  const active = f.read('bookings'), queued = f.read('waiting'), extra = f.read('financials');
  const results = Promise.allSettled([active, queued, extra]);
  await turn(); f.queue.setActiveScope('scope-b');
  const settled = await results;
  assert.ok(settled.every(row => row.status === 'rejected' && row.reason.name === 'AbortError'));
  for (const attempt of f.attempts) { assert.equal(attempt.signal.aborted, true); attempt.resolve('old account'); }
  await turn(); assert.deepEqual(f.queue.snapshot(), []);
  await assert.rejects(f.read('late-old-scope'), { name: 'AbortError' });
});

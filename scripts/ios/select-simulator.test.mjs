import assert from 'node:assert/strict';
import test from 'node:test';
import { selectSimulator } from './select-simulator.mjs';

const phoneId = '11111111-1111-4111-8111-111111111111';
const padId = '22222222-2222-4222-8222-222222222222';
const fixture = () => ({ devices: {
  'com.apple.CoreSimulator.SimRuntime.iOS-27-0': [
    { name: 'iPhone 17', udid: phoneId, isAvailable: true, deviceTypeIdentifier: 'com.apple.CoreSimulator.SimDeviceType.iPhone-17' },
    { name: 'Reylumi-owned-iPad', udid: padId, isAvailable: true, deviceTypeIdentifier: 'com.apple.CoreSimulator.SimDeviceType.iPad-A16' },
  ],
} });

test('default selection retains the existing available family behavior', () => {
  assert.equal(selectSimulator(fixture()), phoneId);
});

test('explicit owned device accepts custom names and validates the actual family', () => {
  const inventory = fixture();
  assert.equal(selectSimulator(inventory, 'ipad', padId.toLowerCase()), padId);
  inventory.devices['com.apple.CoreSimulator.SimRuntime.iOS-27-0'][1].name = 'iPhone misleading name';
  assert.throws(() => selectSimulator(inventory, 'iphone', padId), /does not belong/);
});

test('invalid or absent explicit devices fail without falling back to another device', () => {
  for (const id of ['', 'not-a-uuid', '-'.repeat(36), '33333333-3333-4333-8333-333333333333']) {
    assert.throws(() => selectSimulator(fixture(), 'iphone', id), /UUID|unavailable/);
  }
});

test('unavailable, non-iOS and ambiguous explicit devices are rejected', () => {
  const unavailable = fixture();
  unavailable.devices['com.apple.CoreSimulator.SimRuntime.iOS-27-0'][0].isAvailable = false;
  assert.throws(() => selectSimulator(unavailable, 'iphone', phoneId), /unavailable/);
  const nonIOS = { devices: { 'com.apple.CoreSimulator.SimRuntime.watchOS-27-0': fixture().devices['com.apple.CoreSimulator.SimRuntime.iOS-27-0'] } };
  assert.throws(() => selectSimulator(nonIOS, 'iphone', phoneId), /unavailable/);
  const ambiguous = fixture();
  ambiguous.devices['com.apple.CoreSimulator.SimRuntime.iOS-26-0'] = [...ambiguous.devices['com.apple.CoreSimulator.SimRuntime.iOS-27-0']];
  assert.throws(() => selectSimulator(ambiguous, 'iphone', phoneId), /unavailable/);
});

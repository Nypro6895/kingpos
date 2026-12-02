import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { approvedProfile, validateProfileRecord, validateOutput } from './fetch-notification-distribution-profile.mjs';

const record = { id: approvedProfile.id, attributes: { uuid: approvedProfile.uuid, profileType: 'IOS_APP_STORE', profileState: 'ACTIVE', expirationDate: '2027-10-10T16:37:10Z' } };
const summary = { uuid: approvedProfile.uuid, bundleMatches: true, teamMatches: true, distribution: true, unexpired: true, pushProduction: true, associatedDomains: true, certificateHashes: [approvedProfile.certificateSHA256] };

test('only the active approved same-identity production-push profile passes', () => {
  const now = Date.parse('2026-12-02T00:00:00Z');
  assert.doesNotThrow(() => validateProfileRecord(record, summary, now));
  for (const field of ['bundleMatches', 'teamMatches', 'distribution', 'unexpired', 'pushProduction', 'associatedDomains']) assert.throws(() => validateProfileRecord(record, { ...summary, [field]: false }, now), /MISMATCH/);
  assert.throws(() => validateProfileRecord(record, { ...summary, certificateHashes: ['another-certificate'] }, now), /MISMATCH/);
  assert.throws(() => validateProfileRecord({ ...record, id: 'another-profile' }, summary, now), /APPROVED_ACTIVE_PROFILE_REQUIRED/);
  assert.throws(() => validateProfileRecord(record, summary, Date.parse('2028-01-01T00:00:00Z')), /APPROVED_ACTIVE_PROFILE_REQUIRED/);
});

test('private profile output is a new file under the ephemeral signing directory', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reylumi-profile-test-'));
  const signing = path.join(root, 'signing'); fs.mkdirSync(signing);
  const output = path.join(signing, 'profile.mobileprovision');
  assert.equal(validateOutput(output, root), output);
  assert.throws(() => validateOutput(output, signing), /EPHEMERAL_SIGNING_FILE/);
  assert.throws(() => validateOutput(path.join(signing, 'other.mobileprovision'), root), /EPHEMERAL_SIGNING_FILE/);
  fs.writeFileSync(output, 'synthetic fixture');
  assert.throws(() => validateOutput(output, root), /EPHEMERAL_SIGNING_FILE/);
  fs.unlinkSync(output); fs.rmdirSync(signing); fs.rmdirSync(root);
});

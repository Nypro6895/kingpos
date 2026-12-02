import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { profileSummary } from './apple-native-preflight.mjs';

export const approved = Object.freeze({ bundle: 'com.reylumi.ios', bundleId: 'F58C8Z7572', certificateId: 'Z6S974WBFQ', profileName: 'Reylumi Push Release 20261201', profileType: 'IOS_APP_STORE', capabilities: ['PUSH_NOTIFICATIONS', 'ASSOCIATED_DOMAINS'] });
const origin = 'https://api.appstoreconnect.apple.com';
const check = (value, code) => { if (!value) throw Error(code); };
const safeID = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,150}$/.test(value);

export function approvedRequest(endpoint, method = 'GET', body) {
  if (method === 'GET') return /^\/v1\/(?:bundleIds\?filter%5Bidentifier%5D=com.reylumi.ios&limit=200|bundleIds\/F58C8Z7572\/(?:bundleIdCapabilities|profiles)(?:\?limit=200)?|certificates\/Z6S974WBFQ|profiles\/[A-Za-z0-9_-]+(?:\/certificates\?limit=200)?)$/.test(endpoint) && body === undefined;
  if (method !== 'POST' || !body || Object.keys(body).join() !== 'data') return false;
  const data = body.data;
  if (endpoint === '/v1/bundleIdCapabilities') return data?.type === 'bundleIdCapabilities' && Object.keys(data).sort().join() === 'attributes,relationships,type' && Object.keys(data.attributes ?? {}).join() === 'capabilityType' && approved.capabilities.includes(data.attributes.capabilityType) && JSON.stringify(data.relationships) === JSON.stringify({ bundleId: { data: { type: 'bundleIds', id: approved.bundleId } } });
  if (endpoint === '/v1/profiles') return JSON.stringify(data) === JSON.stringify({ type: 'profiles', attributes: { name: approved.profileName, profileType: approved.profileType }, relationships: { bundleId: { data: { type: 'bundleIds', id: approved.bundleId } }, certificates: { data: [{ type: 'certificates', id: approved.certificateId }] } } });
  return false;
}

export function createClient(env = process.env, fetcher = fetch) {
  return async (endpoint, method = 'GET', body) => {
    check(approvedRequest(endpoint, method, body), 'REQUEST_OUTSIDE_APPROVED_SCOPE');
    check(env.APP_STORE_CONNECT_PRIVATE_KEY && env.APP_STORE_CONNECT_KEY_ID && env.APP_STORE_CONNECT_ISSUER_ID, 'EXISTING_APPLE_CREDENTIALS_REQUIRED');
    const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url'), now = Math.floor(Date.now() / 1000);
    let jwt;
    try { const unsigned = encode({ alg: 'ES256', kid: env.APP_STORE_CONNECT_KEY_ID, typ: 'JWT' }) + '.' + encode({ iss: env.APP_STORE_CONNECT_ISSUER_ID, iat: now, exp: now + 300, aud: 'appstoreconnect-v1' }); jwt = unsigned + '.' + crypto.sign('sha256', Buffer.from(unsigned), { key: env.APP_STORE_CONNECT_PRIVATE_KEY, dsaEncoding: 'ieee-p1363' }).toString('base64url'); } catch { throw Error('EXISTING_APPLE_CREDENTIALS_INVALID'); }
    let response;
    try { response = await fetcher(origin + endpoint, { method, redirect: 'error', headers: { Authorization: 'Bearer ' + jwt, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(30000) }); } catch { throw Error(method === 'POST' ? 'APPLE_WRITE_OUTCOME_UNKNOWN_CHECK_BEFORE_RETRY' : 'APPLE_READ_NOT_CONFIRMED'); }
    const bytes = Buffer.from(await response.arrayBuffer()); check(bytes.length < 8 * 1024 * 1024, 'APPLE_RESPONSE_TOO_LARGE');
    let result; try { result = JSON.parse(bytes.toString('utf8')); } catch { throw Error('APPLE_RESPONSE_UNREADABLE'); }
    return { status: response.status, ...(response.ok ? { result } : { errors: (result.errors ?? []).map(item => ({ code: /^[A-Z0-9._-]{1,150}$/.test(item.code ?? '') ? item.code : 'UNCLASSIFIED' })) }) };
  };
}

function certificateHashes(profile, env) {
  const python = `import os,subprocess,base64,plistlib,hashlib,json\ntry:\n p=subprocess.run(['openssl','cms','-verify','-inform','DER','-noverify','-nosigs'],input=base64.b64decode(os.environ['IOS_PROVISIONING_PROFILE'],validate=True),capture_output=True,timeout=20)\n o=plistlib.loads(p.stdout) if p.returncode==0 else {}\n print(json.dumps([hashlib.sha256(x).hexdigest() for x in o.get('DeveloperCertificates',[])]))\nexcept Exception:print('[]')`;
  const result = spawnSync('python3', ['-c', python], { env: { ...env, IOS_PROVISIONING_PROFILE: profile }, encoding: 'utf8', maxBuffer: 8192, timeout: 25000 });
  try { return result.status === 0 ? JSON.parse(result.stdout) : []; } catch { return []; }
}

export async function provision(env = process.env, request = createClient(env), save = async () => {}) {
  check(env.APPROVED_PROVISIONING_SCOPE === 'reylumi-notifications-same-identity-20261201' && env.GITHUB_REF === 'refs/heads/release/all-pending-20261201-apple-preflight', 'EXPLICIT_APPROVED_CI_SCOPE_REQUIRED');
  const report = { checkedAt: new Date().toISOString(), operation: 'Enable only approved Push/Associated Domains and create same-identity App Store profile; no key/certificate/identity/revocation/archive/upload/tester/metadata action', approved, actions: [], status: 'checking' };
  const persist = async () => save(report);
  await persist();
  try {
    const bundles = await request('/v1/bundleIds?' + new URLSearchParams({ 'filter[identifier]': approved.bundle, limit: '200' }));
    check(bundles.status === 200 && bundles.result?.data?.length === 1, 'EXACT_EXISTING_BUNDLE_REQUIRED');
    const bundle = bundles.result.data[0]; check(bundle.id === approved.bundleId && bundle.attributes?.identifier === approved.bundle && bundle.attributes?.seedId === env.APPLE_TEAM_ID, 'EXISTING_BUNDLE_TEAM_MISMATCH');
    const currentProfile = profileSummary(env); check(currentProfile.bundleMatches && currentProfile.teamMatches && currentProfile.distribution && !currentProfile.expired, 'EXISTING_CI_PROFILE_IDENTITY_REQUIRED');
    const certificate = await request('/v1/certificates/' + approved.certificateId);
    check(certificate.status === 200 && certificate.result?.data?.id === approved.certificateId && certificate.result.data.attributes?.certificateType === 'DISTRIBUTION' && Date.parse(certificate.result.data.attributes.expirationDate) > Date.now(), 'EXISTING_DISTRIBUTION_CERTIFICATE_REQUIRED');
    const certificateHash = crypto.createHash('sha256').update(Buffer.from(certificate.result.data.attributes.certificateContent, 'base64')).digest('hex');
    check(certificateHashes(env.IOS_PROVISIONING_PROFILE, env).includes(certificateHash), 'EXISTING_PROFILE_CERTIFICATE_MISMATCH');
    report.sameIdentityVerified = true; report.certificateSHA256 = certificateHash;
    const before = await request('/v1/bundleIds/' + approved.bundleId + '/bundleIdCapabilities'); check(before.status === 200 && Array.isArray(before.result?.data), 'CAPABILITY_READ_REQUIRED');
    const beforeTypes = before.result.data.map(item => item.attributes?.capabilityType); report.capabilitiesBefore = beforeTypes;
    for (const capabilityType of approved.capabilities) {
      if (beforeTypes.includes(capabilityType)) { report.actions.push({ capabilityType, action: 'already-enabled' }); await persist(); continue; }
      report.actions.push({ capabilityType, action: 'enable-request-started' }); await persist();
      const enabled = await request('/v1/bundleIdCapabilities', 'POST', { data: { type: 'bundleIdCapabilities', attributes: { capabilityType }, relationships: { bundleId: { data: { type: 'bundleIds', id: approved.bundleId } } } } });
      report.actions.push({ capabilityType, action: 'enable-response', http: enabled.status, id: safeID(enabled.result?.data?.id) ? enabled.result.data.id : undefined, errors: enabled.errors }); await persist();
      check(enabled.status === 201 || enabled.status === 409, 'CAPABILITY_ENABLE_NOT_CONFIRMED');
    }
    const after = await request('/v1/bundleIds/' + approved.bundleId + '/bundleIdCapabilities'); check(after.status === 200 && Array.isArray(after.result?.data), 'CAPABILITY_READBACK_REQUIRED');
    report.capabilitiesAfter = after.result.data.map(item => item.attributes?.capabilityType);
    check([...beforeTypes, ...approved.capabilities].every(type => report.capabilitiesAfter.includes(type)), 'REQUIRED_OR_PRESERVED_CAPABILITY_MISSING');
    await persist();
    const profiles = await request('/v1/bundleIds/' + approved.bundleId + '/profiles?limit=200'); check(profiles.status === 200 && Array.isArray(profiles.result?.data) && !profiles.result.links?.next, 'COMPLETE_EXISTING_PROFILE_READ_REQUIRED');
    report.existingProfileIDs = profiles.result.data.map(item => item.id).filter(safeID);
    const same = profiles.result.data.filter(item => item.attributes?.name === approved.profileName); check(same.length <= 1, 'AMBIGUOUS_EXISTING_PROFILE');
    let profile;
    if (same.length) { const fetched = await request('/v1/profiles/' + same[0].id); check(fetched.status === 200, 'EXISTING_NAMED_PROFILE_READ_REQUIRED'); profile = fetched.result?.data; report.profileReused = true; }
    else {
      report.actions.push({ action: 'create-profile-request-started', name: approved.profileName }); await persist();
      const created = await request('/v1/profiles', 'POST', { data: { type: 'profiles', attributes: { name: approved.profileName, profileType: approved.profileType }, relationships: { bundleId: { data: { type: 'bundleIds', id: approved.bundleId } }, certificates: { data: [{ type: 'certificates', id: approved.certificateId }] } } } });
      report.actions.push({ action: 'create-profile-response', http: created.status, id: safeID(created.result?.data?.id) ? created.result.data.id : undefined, errors: created.errors }); await persist();
      check(created.status === 201, 'PROFILE_CREATE_NOT_CONFIRMED'); profile = created.result?.data;
    }
    check(safeID(profile?.id) && profile.attributes?.profileType === approved.profileType && profile.attributes?.profileState === 'ACTIVE' && profile.attributes?.profileContent, 'ACTIVE_EXPECTED_PROFILE_REQUIRED');
    const summary = profileSummary({ ...env, IOS_PROVISIONING_PROFILE: profile.attributes.profileContent });
    const hashes = certificateHashes(profile.attributes.profileContent, env);
    report.profile = { id: profile.id, name: approved.profileName, type: profile.attributes.profileType, ...summary, certificateMatches: hashes.length === 1 && hashes[0] === certificateHash };
    await persist();
    check(summary.bundleMatches && summary.teamMatches && summary.distribution && !summary.expired && summary.pushProduction && summary.associatedDomains && report.profile.certificateMatches, 'NEW_PROFILE_ENTITLEMENTS_OR_IDENTITY_INVALID');
    const readback = await request('/v1/bundleIds/' + approved.bundleId + '/profiles?limit=200');
    check(readback.status === 200 && report.existingProfileIDs.every(id => readback.result?.data?.some(item => item.id === id)) && readback.result.data.some(item => item.id === profile.id), 'OLD_OR_NEW_PROFILE_READBACK_FAILED');
    report.oldProfilesPreserved = true; report.status = 'same-identity-profile-ready'; await persist();
  } catch (error) {
    report.status = 'not-confirmed'; report.error = /^[A-Z_]+$/.test(error?.message ?? '') ? error.message : 'SAFE_PROVISIONING_FAILURE'; await persist();
  }
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await fs.mkdir('build', { recursive: true });
  let result;
  try { result = await provision(process.env, createClient(), async report => fs.writeFile('build/apple-notification-provision.json', JSON.stringify(report, null, 2) + '\n')); } catch { result = { status: 'not-confirmed', error: 'APPROVED_SCOPE_OR_PROVISIONING_UNCONFIRMED' }; await fs.writeFile('build/apple-notification-provision.json', JSON.stringify(result, null, 2)); }
  console.log(JSON.stringify(result));
  if (result.status !== 'same-identity-profile-ready') process.exitCode = 1;
}

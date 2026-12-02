import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const approvedProfile = Object.freeze({ id: 'X4F9GK6968', uuid: '6c875c10-fae4-4292-a4b2-62568f199a41', bundle: 'com.reylumi.ios', type: 'IOS_APP_STORE', certificateSHA256: 'b5ad9b5a3055a499fefaf9f280999bce2c372f2867d1b10c68f88f05242a3944' });
const requireValue = (condition, code) => { if (!condition) throw Error(code); };

export function validateProfileRecord(record, summary, now = Date.now()) {
  requireValue(record?.id === approvedProfile.id && record.attributes?.uuid === approvedProfile.uuid && record.attributes?.profileType === approvedProfile.type && record.attributes?.profileState === 'ACTIVE' && Date.parse(record.attributes.expirationDate) > now, 'APPROVED_ACTIVE_PROFILE_REQUIRED');
  requireValue(summary?.uuid === approvedProfile.uuid && summary.bundleMatches === true && summary.teamMatches === true && summary.distribution === true && summary.unexpired === true && summary.pushProduction === true && summary.associatedDomains === true && Array.isArray(summary.certificateHashes) && summary.certificateHashes.length === 1 && summary.certificateHashes[0] === approvedProfile.certificateSHA256, 'PROFILE_IDENTITY_CERTIFICATE_OR_ENTITLEMENT_MISMATCH');
}

export function validateOutput(output, runnerTemp) {
  requireValue(typeof runnerTemp === 'string' && runnerTemp.length > 0, 'EPHEMERAL_RUNNER_DIRECTORY_REQUIRED');
  const parent = fs.realpathSync(path.dirname(path.resolve(output))), root = fs.realpathSync(runnerTemp);
  requireValue(parent.startsWith(root + path.sep) && path.basename(output) === 'profile.mobileprovision' && !fs.existsSync(output), 'PROFILE_OUTPUT_MUST_BE_NEW_EPHEMERAL_SIGNING_FILE');
  return path.join(parent, 'profile.mobileprovision');
}

function decodeProfile(bytes, team) {
  const python = `import sys,subprocess,plistlib,datetime,hashlib,json,os\ntry:\n p=subprocess.run(['openssl','cms','-verify','-inform','DER','-noverify','-nosigs'],input=sys.stdin.buffer.read(),capture_output=True,timeout=20)\n if p.returncode:raise ValueError()\n o=plistlib.loads(p.stdout);e=o.get('Entitlements',{});team=os.environ['APPLE_TEAM_ID'];expiry=o.get('ExpirationDate');domains=e.get('com.apple.developer.associated-domains',[])\n print(json.dumps({'uuid':o.get('UUID'),'bundleMatches':e.get('application-identifier')==team+'.com.reylumi.ios','teamMatches':o.get('TeamIdentifier')==[team],'distribution':not bool(o.get('ProvisionedDevices')) and not bool(o.get('ProvisionsAllDevices')) and not bool(e.get('get-task-allow')),'unexpired':bool(expiry and expiry>datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)),'pushProduction':e.get('aps-environment')=='production','associatedDomainsIsArray':isinstance(domains,list),'associatedDomainsStringWildcard':domains=='*','associatedDomains':domains=='*' or isinstance(domains,list) and ('*' in domains or all(x in domains for x in ['applinks:reylumi.com','applinks:www.reylumi.com'])),'certificateHashes':[hashlib.sha256(x).hexdigest() for x in o.get('DeveloperCertificates',[])]}))\nexcept Exception:print('{}')`;
  const result = spawnSync('python3', ['-c', python], { input: bytes, env: { ...process.env, APPLE_TEAM_ID: team }, encoding: 'utf8', maxBuffer: 8192, timeout: 25000 });
  try { return result.status === 0 ? JSON.parse(result.stdout) : {}; } catch { return {}; }
}

export async function fetchApprovedProfile(output, env = process.env, fetcher = fetch) {
  const target = validateOutput(output, env.RUNNER_TEMP);
  requireValue(env.APPLE_TEAM_ID && env.APP_STORE_CONNECT_KEY_ID && env.APP_STORE_CONNECT_ISSUER_ID && env.APP_STORE_CONNECT_PRIVATE_KEY, 'EXISTING_APPLE_SIGNING_READ_CREDENTIALS_REQUIRED');
  const now = Math.floor(Date.now() / 1000), encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  let jwt;
  try { const unsigned = encode({ alg: 'ES256', kid: env.APP_STORE_CONNECT_KEY_ID, typ: 'JWT' }) + '.' + encode({ iss: env.APP_STORE_CONNECT_ISSUER_ID, iat: now, exp: now + 300, aud: 'appstoreconnect-v1' }); jwt = unsigned + '.' + crypto.sign('sha256', Buffer.from(unsigned), { key: env.APP_STORE_CONNECT_PRIVATE_KEY, dsaEncoding: 'ieee-p1363' }).toString('base64url'); } catch { throw Error('EXISTING_APPLE_SIGNING_READ_CREDENTIALS_INVALID'); }
  let response;
  try { response = await fetcher('https://api.appstoreconnect.apple.com/v1/profiles/' + approvedProfile.id, { method: 'GET', redirect: 'error', headers: { Authorization: 'Bearer ' + jwt, Accept: 'application/json' }, signal: AbortSignal.timeout(30000) }); } catch { throw Error('APPROVED_PROFILE_READ_NOT_CONFIRMED'); }
  requireValue(response.ok, 'APPROVED_PROFILE_READ_NOT_CONFIRMED');
  const body = Buffer.from(await response.arrayBuffer()); requireValue(body.length < 4 * 1024 * 1024, 'APPROVED_PROFILE_RESPONSE_TOO_LARGE');
  let record; try { record = JSON.parse(body.toString('utf8')).data; } catch { throw Error('APPROVED_PROFILE_RESPONSE_INVALID'); }
  requireValue(typeof record?.attributes?.profileContent === 'string' && /^[A-Za-z0-9+/\r\n]+={0,2}$/.test(record.attributes.profileContent), 'APPROVED_PROFILE_CONTENT_REQUIRED');
  const bytes = Buffer.from(record.attributes.profileContent, 'base64'); requireValue(bytes.length > 0 && bytes.length < 2 * 1024 * 1024, 'APPROVED_PROFILE_CONTENT_SIZE_INVALID');
  const summary = decodeProfile(bytes, env.APPLE_TEAM_ID); console.log(JSON.stringify({profileValidation:summary})); validateProfileRecord(record, summary);
  fs.writeFileSync(target, bytes, { mode: 0o600, flag: 'wx' });
  return { checkedAt: new Date().toISOString(), operation: 'GET existing approved profile only; no Apple mutations or key generation', profileId: approvedProfile.id, profileUUID: approvedProfile.uuid, bundleMatches: true, teamMatches: true, existingCertificateMatches: true, pushProduction: true, associatedDomains: true, expires: record.attributes.expirationDate, profileSHA256: crypto.createHash('sha256').update(bytes).digest('hex') };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try { const receipt = await fetchApprovedProfile(process.argv[2]); fs.mkdirSync('build', { recursive: true }); fs.writeFileSync('build/notification-profile-selection.json', JSON.stringify(receipt, null, 2) + '\n'); console.log(JSON.stringify(receipt)); } catch (error) { console.error(/^[A-Z_]+$/.test(error?.message ?? '') ? error.message : 'APPROVED_PROFILE_SELECTION_FAILED'); process.exitCode = 1; }
}

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { preflight } from './release-version-preflight.mjs';

const origin = 'https://api.appstoreconnect.apple.com';
const allowed = /^\/v1\/(?:bundleIds(?:\/[^/]+\/(?:bundleIdCapabilities|relationships\/bundleIdCapabilities|profiles))?|bundleIdCapabilities\/[^/]+|certificates|profiles\/[^/]+\/certificates)$/;
const validID = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,150}$/.test(value);
const expectedBundle = 'com.reylumi.ios';
export function createReader(env = process.env, fetcher = fetch) {
  return async endpoint => {
    const url = new URL(endpoint, origin);
    if (url.origin !== origin || url.username || url.password || url.hash || !allowed.test(url.pathname)) throw Error('UNSUPPORTED_AUDIT_ENDPOINT');
    if (!env.APP_STORE_CONNECT_KEY_ID || !env.APP_STORE_CONNECT_ISSUER_ID || !env.APP_STORE_CONNECT_PRIVATE_KEY) throw Error('APPLE_READ_CREDENTIALS_MISSING');
    const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
    const now = Math.floor(Date.now() / 1000);
    let jwt;
    try {
      const unsigned = encode({ alg: 'ES256', kid: env.APP_STORE_CONNECT_KEY_ID, typ: 'JWT' }) + '.' + encode({ iss: env.APP_STORE_CONNECT_ISSUER_ID, iat: now, exp: now + 300, aud: 'appstoreconnect-v1' });
      jwt = unsigned + '.' + crypto.sign('sha256', Buffer.from(unsigned), { key: env.APP_STORE_CONNECT_PRIVATE_KEY, dsaEncoding: 'ieee-p1363' }).toString('base64url');
    } catch { throw Error('APPLE_READ_CREDENTIALS_INVALID'); }
    const response = await fetcher(url, { method: 'GET', redirect: 'error', headers: { Authorization: 'Bearer ' + jwt, Accept: 'application/json' }, signal: AbortSignal.timeout(30000) });
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > 8 * 1024 * 1024) throw Error('APPLE_READ_RESPONSE_TOO_LARGE');
    try {
      const result = JSON.parse(bytes.toString('utf8'));
      if (!response.ok) return { status: response.status, errors: (result.errors ?? []).map(item => ({ code: /^[A-Z0-9._-]{1,150}$/.test(item.code ?? '') ? item.code : 'UNCLASSIFIED', parameter: /^[A-Za-z0-9\[\]_.-]{1,150}$/.test(item.source?.parameter ?? '') ? item.source.parameter : undefined })) };
      return { status: response.status, result };
    } catch { throw Error('APPLE_READ_RESPONSE_INVALID'); }
  };
}

// Decode only inside the ephemeral runner. No profile/certificate/private key is
// persisted or returned. OpenSSL errors are discarded and output is fixed JSON.
export function profileSummary(env = process.env) {
  if (!env.IOS_PROVISIONING_PROFILE) return { configured: false };
  const python = `import os,base64,json,subprocess,plistlib,datetime\nr={'configured':True,'decoded':False}\ntry:\n raw=base64.b64decode(os.environ['IOS_PROVISIONING_PROFILE'],validate=True)\n if len(raw)>2097152:raise ValueError()\n p=subprocess.run(['openssl','cms','-verify','-inform','DER','-noverify','-nosigs'],input=raw,capture_output=True,timeout=20)\n if p.returncode:raise ValueError()\n o=plistlib.loads(p.stdout);e=o.get('Entitlements',{});team=os.environ.get('APPLE_TEAM_ID','');expiry=o.get('ExpirationDate')\n r.update({'decoded':True,'bundleMatches':e.get('application-identifier')==team+'.com.reylumi.ios','teamMatches':bool(team) and o.get('TeamIdentifier')==[team],'distribution':not bool(o.get('ProvisionedDevices')) and not bool(o.get('ProvisionsAllDevices')) and not bool(e.get('get-task-allow')),'expires':expiry.isoformat() if expiry else None,'expired':not expiry or expiry<=datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None),'pushProduction':e.get('aps-environment')=='production','pushDevelopment':e.get('aps-environment')=='development','associatedDomains':bool(e.get('com.apple.developer.associated-domains')),'profileUUID':o.get('UUID'),'certificateCount':len(o.get('DeveloperCertificates',[]))})\nexcept Exception:pass\nprint(json.dumps(r))`;
  const result = spawnSync('python3', ['-c', python], { env, encoding: 'utf8', timeout: 25000, maxBuffer: 16384 });
  try { return result.status === 0 ? JSON.parse(result.stdout) : { configured: true, decoded: false }; } catch { return { configured: true, decoded: false }; }
}

export async function audit(env = process.env, read = createReader(env)) {
  const report = { checkedAt: new Date().toISOString(), operation: 'Apple GET requests only; no capabilities, profiles, certificates, keys, tester groups, invitations, metadata or distribution mutations', expectedBundle, configuredNames: Object.fromEntries(['APP_STORE_CONNECT_PRIVATE_KEY', 'APP_STORE_CONNECT_KEY_ID', 'APP_STORE_CONNECT_ISSUER_ID', 'APP_STORE_CONNECT_APP_ID', 'APPLE_TEAM_ID', 'IOS_PROVISIONING_PROFILE'].map(name => [name, Boolean(env[name])])), ciProfile: profileSummary(env) };
  const bundles = await read('/v1/bundleIds?' + new URLSearchParams({ 'filter[identifier]': expectedBundle, limit: '200' }));
  report.bundleReadHTTP = bundles.status;
  const exact = bundles.result?.data?.filter(item => item.attributes?.identifier === expectedBundle) ?? [];
  report.exactBundleCount = exact.length;
  if (exact.length === 1 && validID(exact[0].id)) {
    const bundle = exact[0];
    report.bundle = { id: bundle.id, identifierMatches: true, platform: bundle.attributes.platform, teamMatches: Boolean(env.APPLE_TEAM_ID) && bundle.attributes.seedId === env.APPLE_TEAM_ID };
    let capabilities = await read('/v1/bundleIds/' + bundle.id + '/bundleIdCapabilities?limit=200');
    report.capabilityReadHTTP = capabilities.status;
    report.capabilityReadErrors = capabilities.errors;
    if (capabilities.status !== 200) {
      capabilities = await read('/v1/bundleIds/' + bundle.id + '/bundleIdCapabilities');
      report.capabilityNoQueryReadHTTP = capabilities.status;
      report.capabilityNoQueryReadErrors = capabilities.errors;
    }
    if (capabilities.status !== 200) {
      const links = await read('/v1/bundleIds/' + bundle.id + '/relationships/bundleIdCapabilities');
      report.capabilityRelationshipReadHTTP = links.status;
      report.capabilityRelationshipReadErrors = links.errors;
      if (links.status === 200 && Array.isArray(links.result?.data) && links.result.data.length <= 100) {
        const rows = [];
        let complete = !links.result.links?.next;
        for (const item of links.result.data) {
          if (!validID(item.id)) { complete = false; continue; }
          const detail = await read('/v1/bundleIdCapabilities/' + item.id);
          if (detail.status === 200 && detail.result?.data) rows.push(detail.result.data);
          else complete = false;
        }
        report.capabilityRelationshipComplete = complete;
        capabilities = { status: complete ? 200 : 0, result: { data: rows } };
      }
    }
    report.capabilities = (capabilities.result?.data ?? []).map(item => ({ id: validID(item.id) ? item.id : undefined, type: item.attributes?.capabilityType })).filter(item => typeof item.type === 'string' && /^[A-Z_]+$/.test(item.type));
    report.pushCapabilityExists = capabilities.status === 200 ? report.capabilities.some(item => item.type === 'PUSH_NOTIFICATIONS') : null;
    const profiles = await read('/v1/bundleIds/' + bundle.id + '/profiles?limit=200');
    report.profileReadHTTP = profiles.status;
    report.profiles = (profiles.result?.data ?? []).map(item => ({ id: validID(item.id) ? item.id : undefined, uuid: item.attributes?.uuid, type: item.attributes?.profileType, state: item.attributes?.profileState, expires: item.attributes?.expirationDate, matchesCIProfile: item.attributes?.uuid === report.ciProfile.profileUUID }));
    report.profilesPageTruncated = Boolean(profiles.result?.links?.next);
    const matching = report.profiles.find(item => item.matchesCIProfile && validID(item.id));
    if (matching) {
      const certs = await read('/v1/profiles/' + matching.id + '/certificates?limit=200');
      report.profileCertificateReadHTTP = certs.status;
      report.profileCertificates = (certs.result?.data ?? []).map(item => ({ id: validID(item.id) ? item.id : undefined, type: item.attributes?.certificateType, expires: item.attributes?.expirationDate }));
    }
  }
  try {
    const versions = await preflight({ ...env, EXPECTED_MARKETING_VERSION: '1.0.1' });
    report.versionPreflight = { operation: versions.operation, eligibleForUpload: versions.eligibleForUpload, highestUploadedBuild: versions.highestUploadedBuild, nextBuild: versions.nextBuild, versions: versions.versions, latestBuilds: versions.builds.sort((a, b) => Date.parse(b.uploadedDate) - Date.parse(a.uploadedDate)).slice(0, 8) };
  } catch { report.versionPreflight = { verified: false, error: 'APPLE_VERSION_READ_NOT_CONFIRMED' }; }
  report.profileReadyForApprovedPush = report.ciProfile.bundleMatches === true && report.ciProfile.teamMatches === true && report.ciProfile.distribution === true && report.ciProfile.expired === false && report.ciProfile.pushProduction === true && report.pushCapabilityExists === true;
  report.writePrivilege = 'Not tested; successful GET does not establish capability/profile write authorization';
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  let report;
  try { report = await audit(); } catch { report = { checkedAt: new Date().toISOString(), operation: 'GET only; no Apple mutation', verified: false, error: 'APPLE_NATIVE_PREFLIGHT_NOT_CONFIRMED' }; }
  await fs.mkdir('build', { recursive: true });
  await fs.writeFile('build/apple-native-preflight.json', JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report));
}

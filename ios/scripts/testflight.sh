#!/bin/bash
set -euo pipefail
umask 077
ROOT="$PWD"
# Fail before creating/importing signing material when source or bundle is stale.
node ../scripts/ios/local-bundle-release.mjs verify
SIGNING=$(mktemp -d "$RUNNER_TEMP/reylumi-signing.XXXXXX")
KEYCHAIN="$SIGNING/signing.keychain-db"
KEYCHAIN_PASSWORD=$(openssl rand -hex 24)
PROFILE_PATH=""
PROFILE_LEGACY=""
cleanup() {
  security delete-keychain "$KEYCHAIN" >/dev/null 2>&1 || true
  if [ -n "$PROFILE_PATH" ]; then rm -f "$PROFILE_PATH" "$PROFILE_LEGACY"; fi
  rm -f "$SIGNING/certificate.p12" "$SIGNING/profile.mobileprovision" "$SIGNING/profile.plist" "$SIGNING/private_keys/AuthKey_${APP_STORE_CONNECT_KEY_ID}.p8"
}
trap cleanup EXIT
mkdir -p build "$SIGNING/private_keys"
python3 - "$SIGNING" <<'PY'
import os,base64,pathlib,sys
p=pathlib.Path(sys.argv[1])
(p/'certificate.p12').write_bytes(base64.b64decode(os.environ['IOS_DISTRIBUTION_P12'],validate=True))
(p/'private_keys'/('AuthKey_'+os.environ['APP_STORE_CONNECT_KEY_ID']+'.p8')).write_text(os.environ['APP_STORE_CONNECT_PRIVATE_KEY'])
PY
# Read the approved same-team/bundle/certificate push-enabled profile directly
# inside this ephemeral runner. The historical CI secret remains untouched.
node scripts/fetch-notification-distribution-profile.mjs "$SIGNING/profile.mobileprovision"
security create-keychain -p "$KEYCHAIN_PASSWORD" "$KEYCHAIN"
security set-keychain-settings -lut 21600 "$KEYCHAIN"
security unlock-keychain -p "$KEYCHAIN_PASSWORD" "$KEYCHAIN"
security import "$SIGNING/certificate.p12" -P "$IOS_DISTRIBUTION_PASSWORD" -k "$KEYCHAIN" -T /usr/bin/codesign -T /usr/bin/security
security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$KEYCHAIN_PASSWORD" "$KEYCHAIN" >/dev/null
security list-keychains -d user -s "$KEYCHAIN" "$HOME/Library/Keychains/login.keychain-db"
security cms -D -i "$SIGNING/profile.mobileprovision" > "$SIGNING/profile.plist"
PROFILE_UUID=$(python3 - "$SIGNING" <<'PY'
import plistlib,pathlib,sys,os,datetime
p=pathlib.Path(sys.argv[1]); profile=plistlib.loads((p/'profile.plist').read_bytes())
team=os.environ['APPLE_TEAM_ID']; bundle='com.reylumi.ios'
assert profile['Entitlements']['application-identifier']==team+'.'+bundle
assert profile['TeamIdentifier']==[team]
assert not profile.get('ProvisionedDevices') and not profile.get('ProvisionsAllDevices')
assert not profile['Entitlements'].get('get-task-allow')
assert profile['Entitlements'].get('aps-environment')=='production', 'Push capability missing from distribution profile; refresh the profile before release'
assert profile['ExpirationDate']>datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)
options={'method':'app-store-connect','signingStyle':'manual','teamID':team,'signingCertificate':'Apple Distribution','provisioningProfiles':{bundle:profile['UUID']},'manageAppVersionAndBuildNumber':False,'stripSwiftSymbols':True,'destination':'export'}
(p/'ExportOptions.plist').write_bytes(plistlib.dumps(options))
print(profile['UUID'])
PY
)
PROFILE_PATH="$HOME/Library/Developer/Xcode/UserData/Provisioning Profiles/$PROFILE_UUID.mobileprovision"
PROFILE_LEGACY="$HOME/Library/MobileDevice/Provisioning Profiles/$PROFILE_UUID.mobileprovision"
mkdir -p "$(dirname "$PROFILE_PATH")" "$(dirname "$PROFILE_LEGACY")"
cp "$SIGNING/profile.mobileprovision" "$PROFILE_PATH"
cp "$SIGNING/profile.mobileprovision" "$PROFILE_LEGACY"
EXPECTED_MARKETING_VERSION=$(python3 -c 'import re,pathlib; print(re.search(r"MARKETING_VERSION: \"([^\"]+)\"", pathlib.Path("project.yml").read_text()).group(1))')
export EXPECTED_MARKETING_VERSION
node scripts/release-version-preflight.mjs
BUILD_VERSION=$(python3 -c 'import json; print(json.load(open("build/release-version-preflight.json"))["nextBuild"])')
node ../scripts/ios/local-bundle-release.mjs verify
xcodegen generate
xcodebuild archive -project Reylumi.xcodeproj -scheme Reylumi -configuration Release -destination 'generic/platform=iOS' -archivePath "$ROOT/build/Reylumi.xcarchive" -derivedDataPath "$ROOT/build/DerivedData-signed" CODE_SIGN_STYLE=Manual DEVELOPMENT_TEAM="$APPLE_TEAM_ID" CODE_SIGN_IDENTITY='Apple Distribution' PROVISIONING_PROFILE_SPECIFIER="$PROFILE_UUID" CURRENT_PROJECT_VERSION="$BUILD_VERSION" 2>&1 | tee build/testflight-archive.log
node ../scripts/ios/local-bundle-release.mjs verify "$ROOT/build/Reylumi.xcarchive/Products/Applications/Reylumi.app/LocalAppBundle"
codesign --verify --deep --strict "$ROOT/build/Reylumi.xcarchive/Products/Applications/Reylumi.app"
codesign -d --entitlements :- "$ROOT/build/Reylumi.xcarchive/Products/Applications/Reylumi.app" 2>/dev/null > "$SIGNING/archive-entitlements.plist"
python3 - "$SIGNING/archive-entitlements.plist" <<'PY'
import plistlib,sys,os
e=plistlib.load(open(sys.argv[1],'rb'))
assert e.get('application-identifier')==os.environ['APPLE_TEAM_ID']+'.com.reylumi.ios'
assert e.get('aps-environment')=='production', 'Archived app is missing production APNs entitlement'
assert all(x in e.get('com.apple.developer.associated-domains',[]) for x in ['applinks:reylumi.com','applinks:www.reylumi.com'])
PY
xcodebuild -exportArchive -archivePath "$ROOT/build/Reylumi.xcarchive" -exportPath "$ROOT/build/export" -exportOptionsPlist "$SIGNING/ExportOptions.plist" 2>&1 | tee build/testflight-export.log
unzip -q "$ROOT/build/export/Reylumi.ipa" -d "$SIGNING/export-check"
node ../scripts/ios/local-bundle-release.mjs verify "$SIGNING/export-check/Payload/Reylumi.app/LocalAppBundle"
# Inventory only measured archive/export bundle declarations. Errors stop before upload;
# this is not Xcode's generated Privacy Report or an App Store privacy attestation.
# Resolve only these already-created own parent roots (macOS /var may be an OS alias).
# Append fixed bundle leaves afterward; the collector still rejects bundle symlinks.
PRIVACY_BUILD_ROOT=$(cd "$ROOT/build" && pwd -P)
PRIVACY_SIGNING_ROOT=$(cd "$SIGNING" && pwd -P)
python3 scripts/collect-archive-privacy.py \
  --archive "$PRIVACY_BUILD_ROOT/Reylumi.xcarchive" \
  --exported-app "$PRIVACY_SIGNING_ROOT/export-check/Payload/Reylumi.app" \
  --source-commit "$(git rev-parse HEAD)" \
  --output "$ROOT/build/archive-privacy-inventory.json" \
  --receipt "$ROOT/build/archive-privacy-inventory-receipt.json"
cd "$SIGNING"
xcrun altool --upload-app --type ios --file "$ROOT/build/export/Reylumi.ipa" --apiKey "$APP_STORE_CONNECT_KEY_ID" --apiIssuer "$APP_STORE_CONNECT_ISSUER_ID" 2>&1 | tee "$ROOT/build/testflight-upload.log"
cd "$ROOT"
python3 - "$BUILD_VERSION" <<'PY'
import json,pathlib,sys,subprocess,hashlib,plistlib
files={str(p):hashlib.sha256(p.read_bytes()).hexdigest() for p in pathlib.Path('Reylumi').rglob('*') if p.is_file()}
info=plistlib.loads(pathlib.Path('build/Reylumi.xcarchive/Products/Applications/Reylumi.app/Info.plist').read_bytes())
receipt={'bundle':info['CFBundleIdentifier'],'version':info['CFBundleShortVersionString'],'build':info['CFBundleVersion'],'commit':subprocess.check_output(['git','rev-parse','HEAD'],text=True).strip(),'xcode':subprocess.check_output(['xcodebuild','-version'],text=True).strip(),'upload':'accepted','source_sha256':files}
receipt['notificationProfileSelection']=json.loads(pathlib.Path('build/notification-profile-selection.json').read_text())
pathlib.Path('build/testflight-receipt.json').write_text(json.dumps(receipt,indent=2))
PY
node scripts/check-build-status.mjs "$BUILD_VERSION"

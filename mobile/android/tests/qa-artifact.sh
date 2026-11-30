#!/bin/bash
# Local policy fixture: creates only temporary test APKs and a throwaway key, never installs.
set -euo pipefail
cd -- "$(dirname "$0")/.."
SDK="${ANDROID_SDK_ROOT:-$HOME/Library/Android/sdk}"
BT="${ANDROID_BUILD_TOOLS:-$SDK/build-tools/36.0.0}"
root="$PWD"
tmp="$(mktemp -d /tmp/morro-offline-qa.XXXXXX)"
trap 'rm -rf -- "$tmp"' EXIT
chmod 700 "$tmp"
export MORRO_OFFLINE_TEST_PASSWORD
MORRO_OFFLINE_TEST_PASSWORD="$(openssl rand -hex 24)"
keytool -genkeypair -noprompt -dname "CN=Morrovia Disposable Offline QA" -alias fixture -keyalg RSA -keysize 2048 -validity 1 \
  -storetype PKCS12 -keystore "$tmp/fixture.p12" -storepass:env MORRO_OFFLINE_TEST_PASSWORD >/dev/null 2>&1
fingerprint="$(keytool -exportcert -alias fixture -keystore "$tmp/fixture.p12" -storepass:env MORRO_OFFLINE_TEST_PASSWORD | openssl dgst -sha256 -r | awk '{print $1}')"

function source_apk(){
  cp -- "$1" "$tmp/$2.zip"
  zip -q -j "$tmp/$2.zip" "$root/build/dex/classes.dex"
  "$BT/zipalign" -P 16 4 "$tmp/$2.zip" "$tmp/$2.apk"
}
function sign_fixture(){
  "$BT/apksigner" sign --ks "$tmp/fixture.p12" --ks-pass env:MORRO_OFFLINE_TEST_PASSWORD \
    --v1-signing-enabled false --v2-signing-enabled true --v3-signing-enabled true \
    --out "$tmp/$2.apk" "$tmp/$1.apk" >/dev/null
}
function expect_fail(){
  local detail="$1";shift
  if python3 qa_verify.py "$@" > "$tmp/rejection.txt" 2>&1; then
    echo "Expected a rejection: $detail" >&2;exit 1
  fi
  grep -Fq -- "$detail" "$tmp/rejection.txt"
}

test -s build/resources.apk && test -s build/dex/classes.dex
source_apk "$root/build/resources.apk" unsigned
sign_fixture unsigned signed
python3 qa_verify.py "$tmp/signed.apk" "$fingerprint"
python3 - "$tmp/signed.apk" "$fingerprint" <<'PY'
import sys
sys.dont_write_bytecode = True
from pathlib import Path
from qa_device import main, match_build_payload
apk = Path(sys.argv[1])
match_build_payload(apk, Path("build/resources.apk"), Path("build/dex/classes.dex"))
receipt = Path("build/qa-compile.txt")
if receipt.is_file():
    commit = receipt.read_text().splitlines()[0]
    sys.argv = ["qa_device.py", str(apk), sys.argv[2], commit]
    if main() != 0:
        sys.exit("Offline exact-build preflight failed")
else:
    print("PASS compiled payload match (dirty worktree; exact-build evidence not issued).")
PY
expect_fail "approved public QA signing certificate" "$tmp/signed.apk" "$(printf '%064d' 0)"
expect_fail "could not verify the APK signature" "$tmp/unsigned.apk" "$fingerprint"
cp "$tmp/signed.apk" "$tmp/tampered.apk"
printf 'This APK was changed after signing.\n' > "$tmp/extra.txt"
zip -q -j "$tmp/tampered.apk" "$tmp/extra.txt"
if python3 qa_verify.py "$tmp/tampered.apk" "$fingerprint" > "$tmp/rejection.txt" 2>&1; then
  echo "Expected a rejection for changed signed contents" >&2;exit 1
fi

# Even a valid signature must not authorize a different host.
sed 's/host="staging.morrovia.com"/host="morrovia.com"/' app/src/main/AndroidManifest.xml > "$tmp/AndroidManifest.xml"
"$BT/aapt2" link -o "$tmp/wrong-resources.apk" -I "$SDK/platforms/android-36/android.jar" --manifest "$tmp/AndroidManifest.xml" -A app/src/main/assets --auto-add-overlay -R build/compiled-res.zip
source_apk "$tmp/wrong-resources.apk" wrong-origin
sign_fixture wrong-origin signed-wrong-origin
expect_fail "must use the exact staging callback" "$tmp/signed-wrong-origin.apk" "$fingerprint"
printf '%s\n' "PASS disposable signer checks: valid signed artifact; unsigned, altered, wrong-certificate and wrong-host artifacts rejected."
printf '%s\n' "No artifact was installed or shared. Temporary key and packages will be removed."

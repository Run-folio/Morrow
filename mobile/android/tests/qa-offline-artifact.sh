#!/bin/bash
# Fully local offline QA assembly smoke. Does not keep the temporary key/APK, install, or use ADB.
set -euo pipefail
cd -- "$(dirname "$0")/.."
if [[ $# != 0 ]]; then
  echo "This fixture takes no arguments and never retains an installable APK." >&2
  exit 1
fi
SDK="${ANDROID_SDK_ROOT:-$HOME/Library/Android/sdk}"
BT="${ANDROID_BUILD_TOOLS:-$SDK/build-tools/36.0.0}"
commit="$(git rev-parse HEAD)"
test -s build/compiled-res.zip
python3 - "$commit" <<'PY'
import sys
sys.dont_write_bytecode = True
from pathlib import Path
from qa_device import require_clean_commit, require_compiled_source
c = sys.argv[1]
require_clean_commit(c)
require_compiled_source(Path("build/qa-compile.txt"), c, Path("build/resources.apk"), Path("build/dex/classes.dex"))
PY
umask 077
tmp="$(mktemp -d "${TMPDIR:-/tmp}/morrovia-native-offline.XXXXXX")"
trap 'rm -rf -- "$tmp"' EXIT
"$BT/aapt2" link -o "$tmp/unsigned.zip" -I "$SDK/platforms/android-36/android.jar" \
  --manifest app/src/offlineQa/AndroidManifest.xml -A app/src/main/assets --auto-add-overlay -R build/compiled-res.zip
zip -q -j "$tmp/unsigned.zip" build/dex/classes.dex
"$BT/zipalign" -P 16 4 "$tmp/unsigned.zip" "$tmp/aligned.apk"

export MORRO_SIDE_BY_SIDE_FIXTURE_PASSWORD
MORRO_SIDE_BY_SIDE_FIXTURE_PASSWORD="$(openssl rand -hex 24)"
keytool -genkeypair -noprompt -dname "CN=Morrovia Offline QA Disposable Fixture" -alias fixture -keyalg RSA -keysize 2048 -validity 1 \
  -storetype PKCS12 -keystore "$tmp/fixture.p12" -storepass:env MORRO_SIDE_BY_SIDE_FIXTURE_PASSWORD >/dev/null 2>&1
fingerprint="$(keytool -exportcert -alias fixture -keystore "$tmp/fixture.p12" -storepass:env MORRO_SIDE_BY_SIDE_FIXTURE_PASSWORD \
  | openssl dgst -sha256 -r | awk '{print $1}')"
"$BT/apksigner" sign --ks "$tmp/fixture.p12" --ks-pass env:MORRO_SIDE_BY_SIDE_FIXTURE_PASSWORD \
  --v1-signing-enabled false --v2-signing-enabled true --v3-signing-enabled true \
  --out "$tmp/side-by-side.apk" "$tmp/aligned.apk" >/dev/null
unset MORRO_SIDE_BY_SIDE_FIXTURE_PASSWORD

python3 qa_offline.py "$tmp/side-by-side.apk" "$fingerprint" "$commit"
if python3 qa_verify.py "$tmp/side-by-side.apk" "$fingerprint" > "$tmp/stage-result.txt" 2>&1; then
  echo "The standalone offline lane must not pass the connected staging gate." >&2
  exit 1
fi
grep -Fq "Unexpected Android package." "$tmp/stage-result.txt"
printf '%s\n' "PASS separate offline identity rejected by the connected staging verifier."
printf '%s\n' "No install, ADB, distribution or hosting. The temporary signer and APK are removed on exit."

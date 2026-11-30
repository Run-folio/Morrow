#!/usr/bin/env python3
"""Verify a staged Android QA APK offline. Never signs, installs, or contacts a host."""
import argparse
import hmac
import os
from pathlib import Path
import re
import subprocess
import sys
import xml.etree.ElementTree as ET
import zipfile

APP_ID = "com.morrovia.android"
HOST = "staging.morrovia.com"
CALLBACK = "/mobile/android/complete"
ANDROID = "{http://schemas.android.com/apk/res/android}"
SDK_ENV = ("PATH", "HOME", "JAVA_HOME", "TMPDIR", "SystemRoot")

class VerificationError(Exception):
    pass

def require(check, message):
    if not check:
        raise VerificationError(message)

def normalize_fingerprint(value):
    if not isinstance(value, str):
        raise VerificationError("A public SHA-256 signing fingerprint is required.")
    value = value.strip()
    require(re.fullmatch(r"(?:[0-9A-Fa-f]{2}:){31}[0-9A-Fa-f]{2}|[0-9A-Fa-f]{64}", value),
            "The expected certificate must be a 32-byte SHA-256 fingerprint.")
    return value.replace(":", "").lower()

def signer_fingerprint(report):
    require(re.search(r"^Verifies\s*$", report, re.M), "The APK was not verified.")
    require(re.findall(r"^Number of signers:\s*(\d+)\s*$", report, re.M) == ["1"], "Expected exactly one signing certificate.")
    signatures = re.findall(r"^Signer #(\d+) certificate SHA-256 digest:\s*(\S+)\s*$", report, re.M)
    require(len(signatures) == 1 and signatures[0][0] == "1", "The signing certificate fingerprint was not unique.")
    require(re.search(r"^Verified using v[23](?:\.1)? scheme \([^\n]+\): true\s*$", report, re.M),
            "Expected a verified APK-wide Android signature, not JAR signing alone.")
    return normalize_fingerprint(signatures[0][1])

def named_children(node, tag):
    return sorted(child.get(ANDROID + "name", "") for child in node.findall(tag))

def one(parent, tag):
    found = parent.findall(tag)
    require(len(found) == 1, f"Expected exactly one {tag} in the QA manifest.")
    return found[0]

def require_launchable(node):
    require(node.get(ANDROID + "enabled", "true") == "true" and ANDROID + "permission" not in node.attrib,
            "The reviewed planner entry cannot be disabled or permission-gated.")

def sdk_environment(environ):
    return {**{key: environ[key] for key in SDK_ENV if key in environ}, "LC_ALL": "C"}

def check_manifest(xml):
    try:
        root = ET.fromstring(xml)
    except ET.ParseError as error:
        raise VerificationError("Unable to decode the APK manifest.") from error
    require(root.tag == "manifest" and root.get("package") == APP_ID, "Unexpected Android package.")
    require(not root.findall("instrumentation"), "Instrumented packages are not QA install artifacts.")
    require(not root.findall("uses-split") and not any(key in root.attrib for key in
            ("split", "configForSplit", ANDROID + "isFeatureSplit")), "Expected a standalone QA APK, not a split.")
    uses_sdk = one(root, "uses-sdk")
    require(uses_sdk.get(ANDROID + "minSdkVersion") == "33", "Unexpected minimum Android API level.")
    target = uses_sdk.get(ANDROID + "targetSdkVersion", "")
    require(target.isdecimal() and int(target) >= 34, "Unexpected target Android API level.")
    permissions = sorted(child.get(ANDROID + "name", "") for child in root if child.tag.startswith("uses-permission"))
    require(permissions == ["android.permission.INTERNET"], "The QA app requests permissions outside the reviewed manifest.")

    app = one(root, "application")
    require_launchable(app)
    require(app.get(ANDROID + "isSplitRequired", "false") == "false", "Expected a standalone QA APK, not a split.")
    require(app.get(ANDROID + "allowBackup") == "false", "Device backup must be explicitly disabled.")
    require(app.get(ANDROID + "usesCleartextTraffic") == "false" and ANDROID + "networkSecurityConfig" not in app.attrib,
            "The reviewed QA app must disable cleartext traffic without an overriding network policy.")
    require(all(app.get(ANDROID + key, "false") == "false" for key in ("debuggable", "testOnly")),
            "Only a non-debuggable, non-test-only QA artifact can use the verified staging association.")
    components = [node.tag for node in app if node.tag in {"activity", "activity-alias", "service", "receiver", "provider"}]
    require(components == ["activity"], "Unexpected component in the reviewed QA manifest.")
    activity = one(app, "activity")
    require_launchable(activity)
    require(activity.get(ANDROID + "name") in (".PlannerActivity", APP_ID + ".PlannerActivity")
            and activity.get(ANDROID + "exported") == "true"
            and activity.get(ANDROID + "launchMode") in ("singleTask", "2"),
            "The intended single-task planner entry is missing.")
    filters = activity.findall("intent-filter")
    require(len(filters) == 2, "Unexpected launch or link filters.")
    launches = [node for node in filters if named_children(node, "action") == ["android.intent.action.MAIN"]]
    require(len(launches) == 1 and named_children(launches[0], "category") == ["android.intent.category.LAUNCHER"]
            and sorted(child.tag for child in launches[0]) == ["action", "category"], "Unexpected launcher route.")
    callback = next(node for node in filters if node is not launches[0])
    require(callback.get(ANDROID + "autoVerify") == "true"
            and named_children(callback, "action") == ["android.intent.action.VIEW"]
            and named_children(callback, "category") == ["android.intent.category.BROWSABLE", "android.intent.category.DEFAULT"]
            and sorted(child.tag for child in callback) == ["action", "category", "category", "data"],
            "The staging return must be an auto-verified HTTPS App Link.")
    require(one(callback, "data").attrib == {
        ANDROID + "scheme": "https", ANDROID + "host": HOST, ANDROID + "path": CALLBACK,
    }, "The App Link must use the exact staging callback, with no wildcard or production host.")

def check_archive(apk):
    try:
        with zipfile.ZipFile(apk) as archive:
            names = archive.namelist()
            require(len(names) == len(set(names)), "Unexpected duplicate APK entries.")
            require("AndroidManifest.xml" in names and "classes.dex" in names, "The APK has no manifest or native classes.")
            with archive.open("classes.dex") as dex:
                require(dex.read(4) == b"dex\n", "The APK contains no compiled Android dex.")
    except (zipfile.BadZipFile, KeyError, OSError, RuntimeError) as error:
        raise VerificationError("The APK could not be read safely.") from error

def run(tool, args, failure):
    try:
        result = subprocess.run([str(tool), *args], check=False, capture_output=True, text=True,
                                errors="replace", timeout=45, env=sdk_environment(os.environ))
    except (OSError, subprocess.SubprocessError) as error:
        raise VerificationError(failure) from error
    require(result.returncode == 0, failure)
    return result.stdout

def verify_signed_apk(apk, expected):
    expected = normalize_fingerprint(expected)
    apk = Path(apk).resolve()
    require(apk.is_file(), "Supply an existing local QA APK file.")
    sdk = Path(os.environ.get("ANDROID_SDK_ROOT", str(Path.home() / "Library/Android/sdk")))
    tools = Path(os.environ.get("ANDROID_BUILD_TOOLS", str(sdk / "build-tools/36.0.0")))
    analyzer = sdk / "cmdline-tools/latest/bin/apkanalyzer"
    check_archive(apk)
    run(tools / "zipalign", ["-c", "-P", "16", "4", str(apk)], "The Android SDK could not verify APK alignment.")
    report = run(tools / "apksigner", ["verify", "-Werr", "--verbose", "--print-certs", str(apk)],
                 "The Android SDK could not verify the APK signature.")
    actual = signer_fingerprint(report)
    require(hmac.compare_digest(actual, expected), "The APK does not match the approved public QA signing certificate.")
    xml = run(analyzer, ["manifest", "print", str(apk)], "The Android SDK could not read the signed APK's manifest.")
    return xml, ":".join(actual[x:x+2].upper() for x in range(0, len(actual), 2))

def verify(apk, expected):
    xml, fingerprint = verify_signed_apk(apk, expected)
    check_manifest(xml)
    return fingerprint

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("apk", help="An existing local APK, already signed with the approved QA key")
    parser.add_argument("expected_sha256", help="Expected public QA signing certificate fingerprint")
    args = parser.parse_args()
    try:
        actual = verify(args.apk, args.expected_sha256)
    except VerificationError as error:
        print(f"QA verification failed: {error}", file=sys.stderr)
        return 1
    print(f"PASS offline APK checks: {APP_ID}, {HOST}{CALLBACK}, signing fingerprint {actual}")
    print("This does not verify a hosted association, installed Android behavior, or release readiness.")
    return 0

if __name__ == "__main__":
    sys.exit(main())

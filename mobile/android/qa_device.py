#!/usr/bin/env python3
"""Bind a locally signed QA APK to the clean source build and optionally a specifically approved Android device.

Read-only: no signing, installation, package clearing, link verification changes, sign-in, screenshots or network requests.
The explicit --serial option permits ADB reads on that device; ADB may start a local daemon.
"""
import argparse
import hashlib
import hmac
import json
from pathlib import Path
import os
import re
import sys
import zipfile

sys.dont_write_bytecode = True
from qa_verify import APP_ID, HOST, VerificationError, require, run, verify

HERE = Path(__file__).resolve().parent
BASE_APK = re.compile(r"/data/app/(?:(?:~~)?[A-Za-z0-9_+=-]+/)?" + re.escape(APP_ID) + r"-[A-Za-z0-9_+=-]+/base\.apk")
SIGNING_ENTRY = re.compile(r"META-INF/(?:MANIFEST\.MF|[A-Z0-9_-]{1,64}\.(?:SF|RSA|DSA|EC))", re.I)


def stream_hash(stream):
    digest = hashlib.sha256()
    for chunk in iter(lambda: stream.read(1_048_576), b""):
        digest.update(chunk)
    return digest.hexdigest()


def file_hash(file):
    with file.open("rb") as stream:
        return stream_hash(stream)


def archive_hashes(file):
    with zipfile.ZipFile(file) as archive:
        names = [name for name in archive.namelist() if not name.endswith("/")]
        require(len(names) == len(set(names)), "Duplicate compiled payload entries.")
        data = {}
        for name in names:
            if SIGNING_ENTRY.fullmatch(name):
                continue
            with archive.open(name) as entry:
                data[name] = stream_hash(entry)
    return data


def match_build_payload(apk, resources, dex):
    try:
        reference = archive_hashes(resources)
        require("AndroidManifest.xml" in reference and "resources.arsc" in reference and "classes.dex" not in reference,
                "Run the native check script to compile resources before validating the APK.")
        reference["classes.dex"] = file_hash(dex)
        require(archive_hashes(apk) == reference, "The signed APK payload differs from the locally compiled QA resources or dex.")
    except (OSError, RuntimeError, zipfile.BadZipFile, KeyError) as error:
        raise VerificationError("Could not read the locally compiled QA payload.") from error


def require_clean_commit(commit):
    require(re.fullmatch(r"[a-f0-9]{40}", commit), "Supply the full reviewed Git commit, not a branch or a short hash.")
    args = ["-C", str(HERE)]
    require(run("git", args + ["rev-parse", "HEAD"], "Could not read the reviewed source commit.").strip() == commit,
            "The worktree is not at the reviewed source commit.")
    require(not run("git", args + ["status", "--porcelain", "--untracked-files=normal"], "Could not verify the worktree.").strip(),
            "The source worktree is dirty. Rebuild from the clean reviewed commit.")

def require_compiled_source(record, commit, resources, dex):
    try:
        metadata = record.read_text(encoding="ascii").splitlines()
        require(metadata == [commit, file_hash(resources), file_hash(dex)],
                "The build receipt is stale or disagrees with the reviewed commit and payload. Rebuild from the clean worktree.")
    except (OSError, UnicodeError) as error:
        raise VerificationError("No clean build receipt. Run mobile/android/check.sh at the reviewed commit.") from error


def installed_base(path_report):
    rows = path_report.strip().splitlines()
    require(len(rows) == 1 and rows[0].startswith("package:"), "Expected one installed standalone planner APK.")
    path = rows[0].removeprefix("package:")
    require(BASE_APK.fullmatch(path), "Unrecognised installed planner package path.")
    return path


def remote_hash(answer, expected_path):
    result = re.fullmatch(r"([a-fA-F0-9]{64})[ \t]+" + re.escape(expected_path), answer.strip())
    require(result, "Android did not return a digest for the exact installed planner APK.")
    return result.group(1).lower()


def require_app_link(report):
    # Read only the system verification section, not the user-selected hosts.
    _, marker, state = report.partition("Domain verification state:")
    system = re.split(r"^\s*User\s+\d+:\s*$", state, maxsplit=1, flags=re.M)[0]
    matches = re.findall(r"^[ \t]+" + re.escape(HOST) + r":[ \t]+([^\r\n]+)$", system, re.M)
    require(marker and [s.strip() for s in matches] == ["verified"], "Staging App Link is not OS verified. User-selected or approved manually is insufficient.")
    allowed = re.findall(r"^[ \t]+Verification link handling allowed:[ \t]+(true|false)[ \t]*$", report, re.M)
    require(allowed == ["true"], "Current Android user has not enabled this app’s verified links.")


def read_device(device, port, apk_digest):
    require(re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._:-]{0,119}", device), "Supply one explicitly approved ADB device serial.")
    require(1 <= port <= 65_535, "Invalid local ADB port.")
    sdk = Path(os.environ.get("ANDROID_SDK_ROOT", str(Path.home() / "Library/Android/sdk")))
    adb = sdk / "platform-tools/adb"
    def call(*args):
        return run(adb, ["-P", str(port), "-s", device, *args], "Read-only ADB check failed for the selected device.")
    require(call("get-state").strip() == "device", "The selected Android device is not ready.")
    api = call("shell", "getprop", "ro.build.version.sdk").strip()
    require(re.fullmatch(r"[0-9]{2,3}", api) and int(api) >= 33, "The Android QA candidate requires Android 13 or later.")
    path = installed_base(call("shell", "pm", "path", APP_ID))
    digest = remote_hash(call("exec-out", "/system/bin/toybox", "sha256sum", path), path)
    require(hmac.compare_digest(apk_digest, digest), "The device is running different APK bytes than the reviewed candidate.")
    require_app_link(call("shell", "pm", "get-app-links", "--user", "current", APP_ID))
    return {"sdk": int(api), "installed_sha256": digest, "os_verified_staging_link": True}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("apk", type=Path, help="An existing QA APK assembled from the current clean local build")
    parser.add_argument("expected_fingerprint", help="Independently approved public QA signing certificate fingerprint")
    parser.add_argument("source_commit", help="Reviewed full Git commit used by this local build")
    parser.add_argument("--serial", help="One previously approved, already connected Android device; does not install")
    parser.add_argument("--adb-port", type=int, default=5037, help="Local ADB daemon port only")
    args = parser.parse_args()
    try:
        require_clean_commit(args.source_commit)
        apk = args.apk.resolve()
        resources, dex = HERE / "build/resources.apk", HERE / "build/dex/classes.dex"
        require_compiled_source(HERE / "build/qa-compile.txt", args.source_commit, resources, dex)
        verify(apk, args.expected_fingerprint)
        match_build_payload(apk, resources, dex)
        digest = file_hash(apk)
        result = {"source_commit": args.source_commit, "apk_sha256": digest, "payload_matches_local_compile": True}
        if args.serial:
            result["device"] = read_device(args.serial, args.adb_port, digest)
        print(json.dumps(result, sort_keys=True))
        print("This is a build/device preflight, not the browser return, gesture, provider, staging-isolation or release test.")
        return 0
    except (VerificationError, OSError) as error:
        print("Android QA preflight failed: " + (str(error) if isinstance(error, VerificationError) else "Could not read the selected artifact."), file=sys.stderr)
        return 1

if __name__ == "__main__":
    sys.exit(main())

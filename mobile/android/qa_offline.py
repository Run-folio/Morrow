#!/usr/bin/env python3
"""Check the separate, offline-only Android artifact. Never treats it as the staged app."""
import argparse
import os
from pathlib import Path
import sys
import xml.etree.ElementTree as ET

sys.dont_write_bytecode = True
from qa_verify import ANDROID, APP_ID, VerificationError, one, require, run, verify_signed_apk
from qa_device import HERE, archive_hashes, file_hash, require_clean_commit, require_compiled_source

OFFLINE_ID = "com.morrovia.android.offlineqa"
OFFLINE_LABEL = "Morrovia Offline QA"

def contract(node, **expected):
    return node.attrib == {ANDROID + key: value for key, value in expected.items()}

def check_offline_manifest(xml, theme="@style/MorroviaPlanner"):
    try:
        root = ET.fromstring(xml)
    except ET.ParseError as error:
        raise VerificationError("Unable to decode the offline QA manifest.") from error
    require(root.tag == "manifest" and root.get("package") == OFFLINE_ID, "Expected the separate offline QA app ID.")
    require(not set(root.attrib) - {
        "package", "platformBuildVersionCode", "platformBuildVersionName",
        ANDROID + "compileSdkVersion", ANDROID + "compileSdkVersionCodename",
    }, "Unexpected manifest attributes in offline QA.")
    require(sorted(child.tag for child in root) == ["application", "uses-sdk"],
            "Offline QA must not request permissions, declare queries, links, or instrumentation.")
    require(contract(one(root, "uses-sdk"), minSdkVersion="33", targetSdkVersion="34"), "Unexpected Android SDK scope.")
    app = one(root, "application")
    require(contract(app, label=OFFLINE_LABEL, theme=theme, allowBackup="false", usesCleartextTraffic="false"),
            "Offline QA must use the same theme, separate label, no backup or optional capabilities.")
    require([child.tag for child in app] == ["activity"], "Offline QA must expose only the reviewed launcher activity.")
    activity = one(app, "activity")
    common = {"name": APP_ID + ".PlannerActivity", "exported": "true"}
    require(any(contract(activity, launchMode=mode, **common) for mode in ("2", "singleTask")),
            "Offline QA must launch the existing native planner.")
    require([child.tag for child in activity] == ["intent-filter"], "Offline QA cannot claim an App Link or extra routes.")
    launcher = one(activity, "intent-filter")
    require(not launcher.attrib and sorted(child.tag for child in launcher) == ["action", "category"]
            and contract(one(launcher, "action"), name="android.intent.action.MAIN")
            and contract(one(launcher, "category"), name="android.intent.category.LAUNCHER"),
            "Offline QA must have a launcher-only intent filter.")

def check_payload(apk, connected, dex, aapt):
    # The compiled variant's resource-table package matches its app ID so Android default
    # resource lookups work. The semantic resource list and actual draws/assets must match.
    variant = archive_hashes(apk)
    reviewed = archive_hashes(connected)
    for entry in ("AndroidManifest.xml", "resources.arsc"):
        require(entry in variant and entry in reviewed, "Both builds require compiled manifest and resource table.")
        del variant[entry], reviewed[entry]
    reviewed["classes.dex"] = file_hash(dex)
    require(variant == reviewed, "The offline package does not reuse the connected build's byte-identical code, assets, and drawables.")
    def resource_table(path, app_id):
        lines = run(aapt, ["dump", "resources", str(path)], "Could not decode the Android resource table.").splitlines()
        expected = f"Package name={app_id} id=7f"
        require(lines.count(expected) == 1, "The compiled resource namespace does not match the installed app ID.")
        return [line for line in lines if line != expected]
    table = resource_table(connected, APP_ID)
    require(resource_table(apk, OFFLINE_ID) == table, "The offline resource table differs beyond its namespace.")
    matches = [line.strip().split()[1] for line in table if line.strip().startswith("resource ") and line.rstrip().endswith("style/MorroviaPlanner")]
    require(len(matches) == 1, "The compiled planner theme was not unique.")
    return "@ref/" + matches[0]

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("apk", type=Path)
    parser.add_argument("expected_fingerprint", help="Public signing fingerprint from the independent local build")
    parser.add_argument("source_commit", help="Reviewed full commit used for the connected source build")
    args = parser.parse_args()
    try:
        require_clean_commit(args.source_commit)
        connected, dex = HERE / "build/resources.apk", HERE / "build/dex/classes.dex"
        require_compiled_source(HERE / "build/qa-compile.txt", args.source_commit, connected, dex)
        xml, _ = verify_signed_apk(args.apk, args.expected_fingerprint)
        sdk = Path(os.environ.get("ANDROID_SDK_ROOT", str(Path.home() / "Library/Android/sdk")))
        bt = Path(os.environ.get("ANDROID_BUILD_TOOLS", str(sdk / "build-tools/36.0.0")))
        theme = check_payload(args.apk, connected, dex, bt / "aapt2")
        check_offline_manifest(xml, theme)
    except (VerificationError, OSError, ValueError) as error:
        print(f"Offline QA rejected: {error}", file=sys.stderr)
        return 1
    print("PASS side-by-side offline package: isolated launcher, no permissions or App Links, same native code/assets/drawables.")
    print("No device, hosted auth, saved-trip flows, or release verified.")
    return 0

if __name__ == "__main__":
    sys.exit(main())

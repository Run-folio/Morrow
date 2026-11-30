import importlib.util
from pathlib import Path
import sys
import tempfile
import unittest
import zipfile

module = Path(__file__).resolve().parents[1] / "qa_device.py"
sys.path.insert(0, str(module.parent))
spec = importlib.util.spec_from_file_location("qa_device", module)
qa = importlib.util.module_from_spec(spec)
spec.loader.exec_module(qa)

VERIFIED = """com.morrovia.android:
    Domain verification state:
      staging.morrovia.com: verified
    User 0:
      Verification link handling allowed: true
      Selection state:
        Enabled:
          staging.morrovia.com
"""
BASE = "/data/app/~~proof_/com.morrovia.android-abc=/base.apk"

class DeviceGateTest(unittest.TestCase):
    def test_requires_os_verification_instead_of_selection(self):
        qa.require_app_link(VERIFIED)
        for bad in ("none", "approved", "system_configured", "1024", "user"):
            with self.assertRaises(qa.VerificationError):
                qa.require_app_link(VERIFIED.replace("verified", bad))
        for bad in ("Verification link handling allowed: false", "Verification link handling unknown"):
            with self.assertRaises(qa.VerificationError):
                qa.require_app_link(VERIFIED.replace("Verification link handling allowed: true", bad))

    def test_device_package_paths_cannot_inject_a_shell_command_or_select_splits(self):
        self.assertEqual(qa.installed_base("package:" + BASE + "\n"), BASE)
        for bad in ("/data/app/base.apk&&id", BASE+"\npackage:/data/app/split.apk", "/tmp/base.apk", BASE.replace("com.morrovia.android", "..")):
            with self.assertRaises(qa.VerificationError):
                qa.installed_base("package:"+bad)

    def test_remote_hash_must_be_for_the_exact_requested_base(self):
        sample = "12"*32
        self.assertEqual(qa.remote_hash(sample+"  "+BASE+"\n", BASE), sample)
        for bad in (sample+"  /data/app/other.apk", "- " + BASE, sample+"  "+BASE+"\n"+sample+"  "+BASE):
            with self.assertRaises(qa.VerificationError):
                qa.remote_hash(bad,BASE)

    def test_exact_linked_resources_and_dex_not_just_a_same_signer_package(self):
        with tempfile.TemporaryDirectory() as root:
            p = Path(root)
            base, dex, candidate = (p/"resources.apk",p/"classes.dex",p/"candidate.apk")
            reference = {"AndroidManifest.xml": b"manifest", "assets/one": b"one", "resources.arsc": b"layout"}
            def archive(file, members):
                with zipfile.ZipFile(file,"w") as z:
                    for name, value in members.items():
                        z.writestr(name,value)
            archive(base,reference)
            dex.write_bytes(b"dex\nverified")
            members = {**reference, "classes.dex": dex.read_bytes()}
            archive(candidate,members)
            qa.match_build_payload(candidate,base,dex)
            for changed in ({**members,"classes.dex":b"dex\nchanged"}, {**members,"assets/one":b"wrong"}, {**members,"assets/extra":b"extra"}):
                archive(candidate,changed)
                with self.assertRaises(qa.VerificationError):
                    qa.match_build_payload(candidate,base,dex)

    def test_a_previous_compile_cannot_be_mistaken_for_the_reviewed_commit(self):
        with tempfile.TemporaryDirectory() as root:
            work = Path(root)
            resources, dex, stamp = work/"resources.apk", work/"classes.dex", work/"qa-compile.txt"
            resources.write_bytes(b"resources")
            dex.write_bytes(b"dex\nsnapshot")
            commit = "ab"*20
            stamp.write_text("\n".join((commit,qa.file_hash(resources),qa.file_hash(dex)))+"\n")
            qa.require_compiled_source(stamp,commit,resources,dex)
            with self.assertRaises(qa.VerificationError):
                qa.require_compiled_source(stamp,"cd"*20,resources,dex)
            dex.write_bytes(b"dex\nnot-original")
            with self.assertRaises(qa.VerificationError):
                qa.require_compiled_source(stamp,commit,resources,dex)

if __name__ == '__main__':
    unittest.main()

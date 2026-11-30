import importlib.util
from pathlib import Path
import sys
import unittest

module = Path(__file__).resolve().parents[1] / "qa_verify.py"
spec = importlib.util.spec_from_file_location("qa_verify", module)
qa = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = qa
spec.loader.exec_module(qa)

MANIFEST = (module.parent / "app/src/main/AndroidManifest.xml").read_text()
EXAMPLE = "78" * 32
GOOD_SIGNATURE = f"""Verifies
Verified using v1 scheme (JAR signing): false
Verified using v2 scheme (APK Signature Scheme v2): true
Verified using v3 scheme (APK Signature Scheme v3): true
Number of signers: 1
Signer #1 certificate SHA-256 digest: {EXAMPLE}
"""

class ArtifactPolicyTest(unittest.TestCase):
    def test_exact_recorded_qa_manifest(self):
        qa.check_manifest(MANIFEST)

    def test_wrong_identity_cleartext_or_backup_are_rejected(self):
        for old, bad in [
            ("com.morrovia.android", "com.other.android"),
            ('usesCleartextTraffic="false"', 'usesCleartextTraffic="true"'),
            ('allowBackup="false"', 'allowBackup="true"'),
            ('allowBackup="false"', 'debuggable="true" allowBackup="false"'),
        ]:
            with self.subTest(bad=bad), self.assertRaises(qa.VerificationError):
                qa.check_manifest(MANIFEST.replace(old, bad))

    def test_domain_scheme_literal_path_verification_and_extra_export_are_rejected(self):
        for old, bad in [
            ('host="staging.morrovia.com"', 'host="morrovia.com"'),
            ('path="/mobile/android/complete"', 'pathPrefix="/mobile/android"'),
            ('scheme="https" android:host', 'scheme="http" android:host'),
            ('autoVerify="true"', 'autoVerify="false"'),
            ('</application>', '<receiver android:name=".Surprise" android:exported="true"/></application>'),
        ]:
            with self.subTest(bad=bad), self.assertRaises(qa.VerificationError):
                qa.check_manifest(MANIFEST.replace(old, bad))

    def test_unlaunchable_instrumented_or_split_manifest_is_rejected(self):
        for old, bad in [
            ("<application ", '<application android:enabled="false" '),
            ("<activity ", '<activity android:enabled="false" '),
            ("<application ", '<application android:permission="android.permission.INTERNET" '),
            ("<activity ", '<activity android:permission="android.permission.INTERNET" '),
            ("</manifest>", '<instrumentation android:name=".Tool" android:targetPackage="com.morrovia.android"/></manifest>'),
            ("<manifest ", '<manifest split="another" '),
            ("</manifest>", '<uses-split android:name="extra"/></manifest>'),
            ("<application ", '<application android:isSplitRequired="true" '),
        ]:
            with self.subTest(bad=bad), self.assertRaises(qa.VerificationError):
                qa.check_manifest(MANIFEST.replace(old, bad))

    def test_sdk_children_do_not_inherit_service_or_vm_injection_variables(self):
        self.assertEqual(qa.sdk_environment({
            "PATH": "/bin", "HOME": "/test", "JAVA_TOOL_OPTIONS": "not-a-tool-option",
            "STAGING_PRIVATE_VALUE": "synthetic", "LC_ALL": "de_DE",
        }), {"PATH": "/bin", "HOME": "/test", "LC_ALL": "C"})

    def test_checked_public_fingerprint_has_exact_32_byte_format(self):
        self.assertEqual(qa.normalize_fingerprint(":".join(["78"] * 32)), EXAMPLE)
        self.assertEqual(qa.normalize_fingerprint(EXAMPLE), EXAMPLE)
        for value in (EXAMPLE + "ab", EXAMPLE[:-1], "?" * 64, ":" + EXAMPLE, "78:78"):
            with self.subTest(value=value), self.assertRaises(qa.VerificationError):
                qa.normalize_fingerprint(value)

    def test_signature_must_be_unique_and_cover_apk_contents(self):
        self.assertEqual(qa.signer_fingerprint(GOOD_SIGNATURE), EXAMPLE)
        for bad in (
            GOOD_SIGNATURE + "Signer #2 certificate SHA-256 digest: " + EXAMPLE,
            GOOD_SIGNATURE.replace("Number of signers: 1", "Number of signers: 2"),
            GOOD_SIGNATURE.replace(": true", ": false"),
            "DOES NOT VERIFY",
        ):
            with self.subTest(bad=bad), self.assertRaises(qa.VerificationError):
                qa.signer_fingerprint(bad)

if __name__ == "__main__":
    unittest.main()

from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from qa_verify import VerificationError, check_manifest
from qa_offline import check_offline_manifest

OFFLINE = """<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="com.morrovia.android.offlineqa">
  <uses-sdk android:minSdkVersion="33" android:targetSdkVersion="34"/>
  <application android:label="Morrovia Offline QA" android:theme="@style/MorroviaPlanner" android:allowBackup="false" android:usesCleartextTraffic="false">
    <activity android:name="com.morrovia.android.PlannerActivity" android:exported="true" android:launchMode="singleTask">
      <intent-filter><action android:name="android.intent.action.MAIN"/><category android:name="android.intent.category.LAUNCHER"/></intent-filter>
    </activity>
  </application>
</manifest>"""

class OfflineManifestTest(unittest.TestCase):
    def test_offline_launcher_verifies_only_as_offline(self):
        check_offline_manifest(OFFLINE)
        with self.assertRaises(VerificationError):
            check_manifest(OFFLINE)

    def test_connected_package_is_never_accepted_as_offline(self):
        stage = Path(__file__).resolve().parents[1] / "app/src/main/AndroidManifest.xml"
        with self.assertRaises(VerificationError):
            check_offline_manifest(stage.read_text())
        with self.assertRaises(VerificationError):
            check_offline_manifest(OFFLINE.replace(".offlineqa", ""))

    def test_permissions_links_or_extra_components_are_rejected(self):
        for old, extra in [
            ("<application ", '<uses-permission android:name="android.permission.INTERNET"/><application '),
            ("<application ", '<queries/><application '),
            ("</activity>", '<intent-filter android:autoVerify="true"><action android:name="android.intent.action.VIEW"/><data android:scheme="https" android:host="staging.morrovia.com"/></intent-filter></activity>'),
            ("</application>", '<activity-alias android:name=".A" android:targetActivity="com.morrovia.android.PlannerActivity"/></application>'),
            ("</application>", '<service android:name=".Network"/></application>'),
            ("</manifest>", '<instrumentation android:name=".Test"/></manifest>'),
            ("<manifest ", '<manifest android:sharedUserId="example.shared" '),
        ]:
            with self.subTest(extra=extra), self.assertRaises(VerificationError):
                check_offline_manifest(OFFLINE.replace(old, extra))

    def test_altered_safety_identity_or_entry_is_rejected(self):
        for old, new in [
            ("Morrovia Offline QA", "Morrovia"),
            ('allowBackup="false"', 'allowBackup="true"'),
            ('usesCleartextTraffic="false"', 'usesCleartextTraffic="true"'),
            ('allowBackup="false"', 'allowBackup="false" debuggable="true"'),
            ('allowBackup="false"', 'allowBackup="false" testOnly="true"'),
            ("com.morrovia.android.PlannerActivity", ".PlannerActivity"),
            ("@style/MorroviaPlanner", "@style/AnUnreviewedTheme"),
            ('exported="true"', 'exported="false"'),
            ("android.intent.action.MAIN", "android.intent.action.VIEW"),
            ("android.intent.category.LAUNCHER", "android.intent.category.BROWSABLE"),
        ]:
            with self.subTest(new=new), self.assertRaises(VerificationError):
                check_offline_manifest(OFFLINE.replace(old, new))

# Android candidate: acceptance run

**Current gate:** choose one authorized, already available Android 13+ test phone or an existing emulator. November 24 verified older previews on a separate Android 15 cloud emulator, not on this Mac. The present workspace has no bootable image or connected Android device. The authorized Linux cloud has no KVM; [Android's software override](https://developer.android.com/studio/run/emulator-commandline) is unsupported and slow, not a verified fallback for visual/timing evidence. Do not install an emulator image on a constrained Mac, rent a service, or use personal accounts/trips for this walkthrough.

## Separate offline side-by-side lane

`bash mobile/android/check.sh` followed by `bash mobile/android/tests/qa-offline-artifact.sh` verifies a locally assembled, throwaway-signed **Morrovia Offline QA** package on a clean revision. Its app ID is `com.morrovia.android.offlineqa`, not the connected `com.morrovia.android`. It has a separate Android app-data sandbox, no backup, no permissions, no browser queries, and no verified or unverified App Links. It neither starts account/owner clients nor sends autocomplete/planner calls. The verifier compares the same dex, assets and compiled drawables, and binds the resource table and theme to the isolated package namespace. The connected verifier rejects it. The fixture never keeps or installs the APK/key and never uses a staging signer.

After separate approval for an installable offline build and the exact target phone, use it only for device step 1 below, the bundled map's pan/pinch/zoom and selection, Search entry/form/keyboard/cancel, dates and party size. No existing install needs to be replaced or reset. Selection is only in the labelled tour; Search starts empty, allows local date/party changes, and explicitly disables remote destination lookup and sign-in. This lane cannot verify real suggestions, Builder submission, save/reopen, saved map or provider flows, or browser return. It does not change the connected QA/release gates, and is not an APK to give to travellers.

## 1. Bind the exact reviewed build to a device

On the isolated clean native revision:

```sh
git rev-parse HEAD
bash mobile/android/check.sh
python3 mobile/android/qa_device.py /path/to/existing-signed-qa.apk PUBLIC_QA_SHA256 FULL_GIT_SHA
# After separate authorization to install this candidate and enable staging:
python3 mobile/android/qa_device.py /path/to/existing-signed-qa.apk PUBLIC_QA_SHA256 FULL_GIT_SHA --serial APPROVED_DEVICE
```

Use the independently approved QA **public** fingerprint, not a value self-reported by the APK. Build first from the clean exact revision; the script records its resources and dex hashes in ignored local build output. The read-only verifier checks that record, signature, manifest and exact APK payload. With a serial it additionally checks Android API level, the exact installed APK bytes, and the staging host's OS-verified link state for the current user. It does not sign, install, pair, clear app data, change link associations, take screenshots or contact staging. An unreadable installed APK is a blocker; do not use root or bypass proof. An OS **verified** state is required; user-selected, developer-approved and an injected callback are not substitutes.

**Already runnable offline:** `bash mobile/android/check.sh`, `python3 -m unittest discover -s mobile/android/tests -p 'test_qa*.py'`, disposable signing policy via `bash mobile/android/tests/qa-artifact.sh`, and the existing isolated Better Auth/PostgreSQL/Java loopback. None of these runs Android UI. A previously approved, installed spare device can verify splash, reduced motion, tour, Skip and real Search surface without staging using a fresh test profile. Never clear an existing install's data for QA.

## 2. Confirm isolated staging before any end-to-end link or writes

- Start from the exact reviewed server revision and **separate** approval for staging migration/deploy and the QA certificate association. Do not wire production DNS, secret manager, database, certificate registration, staff account, or browser session to Android QA. Native first-party calls, including anonymous autocomplete, are pinned to `https://staging.morrovia.com`. Approved third-party thumbnails/attribution and distinct provider calls still require the review below.
- Satisfy the existing `staging:preflight` on the independently pinned Neon staging target. It verifies the supplied config, approved database hostname/name, migration attestation, selected base schema and allowed provider settings, not the deployed environment, complete auth/receipt schema, grants, all provider switches, verified app association or runtime behaviour. Do not run it against an unverified URL. Check the actual deployed target and trusted stage-only secret separately; never paste credentials into test logs.
- Verify applicable historical schema and role permissions. The isolated owner harness needs historical `0001`, `0009` (Better Auth), `0011`, and `0013`; the staging isolation attestation also expects `0004`, `0006`, `0010` and `0017`. The candidate requires `0016` (Viator admission) and `0019`–`0022` for personal plans, saved activities, planned stays and transport marks respectively. Check grants, indexes, references and isolation; this worktree is not a fresh-database migration bundle. `0018` is an unrelated Google export, not the native calendar viewer. No blind migration replay.
- On staging only, `MORROVIA_ANDROID_STAGING_HANDOFF=1` requires the exact staging environment and origins in `lib/easyt/mobile/android-auth-policy.ts` and an approved QA public SHA-256 fingerprint. Confirm staging asset links published for that exact fingerprint; production must not register it. Use two disposable email accounts A/B; don't rely on an operator's normal browser being signed in.
- Default Stay search and Transport mark to off. Enable `MORROVIA_ANDROID_STAY_SEARCH` only after `0021` and explicit approval of the existing OSM map lookup lane/capacity; no Stay22 swap or booking. Enable `MORROVIA_ANDROID_TRANSPORT_MARK` only after `0022`. Viator must be **sandbox** with a dedicated sandbox credential, or unavailable; verify there is no production key/mode in the deployed staging configuration, because generic staging preflight does not enforce Viator's resolver. Rendering a listing never proves availability. Don't poll providers or open booking/payment links.

## 3. Device run (disposable Android profile and trips only)

For each numbered row, record PASS / FAIL / BLOCKED, full commit and APK SHA from preflight, Android API, exact failed step, and redacted evidence. Never record identifiers, emails, browser consent URLs, fragments, tokens or private notes.

| Step | Action and pass criterion |
| --- | --- |
| 1. Entry | Offline, launch a fresh disposable profile. The centered blue wordmark fades in place, example map stays visible, sample pin/chip select the same stop, preview and Start lead to blank real Search; Skip also goes straight there. With reduced motion repeat in another disposable profile, no jump/fade; test Back, background/reopen, rotation and large text/TalkBack. |
| 2. Guest then A | Online after staging approval, use real autocomplete to build a future seven-day **Tokyo → Osaka → Tokyo** draft. No sample data or account cookies in guest search. Pause/resume keeps the draft. Sign in with the OS default browser, explicitly approve and tap the real staging HTTPS return, then explicitly save. Force-stop only the approved disposable app and reopen from My Trips. Existing draft and callback bypass the tour. |
| 3. Exact repeated stop | In Days, choose a day of the second Tokyo visit, create “QA walk” at 18:30 and edit it to 19:45. Reopen: exactly one entry, same day and second occurrence, first visit unchanged. Do not try to emulate a dropped acknowledgement by changing a real user's network/privacy settings; the disposable loopback already tests exact replay, and device offline/retry may only run on the approved profile. |
| 4. Activities and Stays | At the same day/visit, on approved sandbox data check Viator photos/detail, Add → one saved untimed item on that day, reopened after launch; no purchase/availability claim. In Stays choose only an eligible QA stop, select a listed property and compare the same numbered map pin, save/reopen as **planned**, not booked. Verify protected existing sample stay stays unchanged; if an optional feature is disabled, verify clean unavailable/hidden state and mark positive provider check BLOCKED. |
| 5. Map and Transport | Zoom via buttons and pinch, pan via touch and direction menu, reset Whole route, and inspect the exact dated leg on Map. Test Back/keyboard/TalkBack and small/landscape layout. From the map open that same Transport leg; on an eligible fixture only, mark as already booked and reopen. It records a traveller mark only, preserves imported data and returns to the same mapped leg. If the trip has no eligible dated leg, mark that positive row BLOCKED rather than inventing eligibility. |
| 6. Owner isolation and logout | Sign out; no saved-trip view or private previews remain. Sign in as disposable B; A's trip is absent and cannot open through the supported path. Return as A and verify A's saved edits remain. Sign out again. Preserve any staging test evidence only in the agreed QA location and do not remove records outside the disposable test area. |

Do not mark the app release-ready on the basis of the offline verifier or a partial table.

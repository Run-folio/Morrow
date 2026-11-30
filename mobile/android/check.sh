#!/bin/bash
set -euo pipefail
cd -- "$(dirname "$0")"
SDK="${ANDROID_SDK_ROOT:-$HOME/Library/Android/sdk}"
BT="${ANDROID_BUILD_TOOLS:-$SDK/build-tools/36.0.0}"
ANDROID_JAR="$SDK/platforms/android-36/android.jar"
JAVA_DIR=app/src/main/java/com/morrovia/android
ASSETS=app/src/main/assets
for asset in search-hero.png white-brand.png Geist-Variable.ttf Geist-OFL.txt; do test -s "$ASSETS/$asset"; done
for asset in splash-wordmark tour-wordmark continue; do test -s "$ASSETS/intro/$asset.png"; done
for icon in app-mark train-front chevron-down chevron-up plane car-front ship route; do test -s "$ASSETS/transport/$icon.png"; done
test -s "$ASSETS/transport/Lucide-LICENSE"
for icon in days stays transport; do test -s "$ASSETS/overview/$icon.png"; done
for icon in overview itinerary map transport more close edit next stays users; do test -s "$ASSETS/workspace/$icon.png"; done
for arrow in previous next; do test -s "$ASSETS/itinerary/$arrow.png"; done
for geo in natural-earth-50m.bin.gz Natural-Earth-NOTICE.txt World-Atlas-LICENSE.txt; do test -s "$ASSETS/map/$geo"; done
mkdir -p build/test build/classes build/dex
rm -f -- build/qa-compile.txt
find build/test build/classes -type f -name '*.class' -delete
find build/dex -type f -name 'classes*.dex' -delete
source_revision="$(git rev-parse HEAD 2>/dev/null || :)"
source_clean="$(git status --porcelain --untracked-files=normal 2>/dev/null || printf 'status-unavailable')"
javac --release 17 -d build/test "$JAVA_DIR"/{ApiContract,MorroviaApi,TripEditor,DraftCheckpoint,BrowserGrant,TransportDisplay,TripCalendar,BasicRouteMapProjection,BasicRouteMapViewport,RouteMapInteraction,MapTouchIntent,WorkspaceNav,FirstRunFlow,TourMapExample,ConnectedBuild}.java tests/{ApiContractTest,SessionTransportTest,TripEditorTest,DraftCheckpointTest,BrowserGrantTest,TransportDisplayTest,TripCalendarTest,StaticMapProjectionTest,BasicRouteMapViewportTest,RouteMapInteractionTest,MapTouchIntentTest,WorkspaceNavTest,FirstRunFlowTest,TourMapExampleTest,ConnectedBuildTest}.java
java -cp build/test com.morrovia.android.BrowserGrantTest
java -cp build/test com.morrovia.android.ApiContractTest
java -cp build/test com.morrovia.android.SessionTransportTest
java -cp build/test com.morrovia.android.TripEditorTest
java -cp build/test com.morrovia.android.DraftCheckpointTest
java -cp build/test com.morrovia.android.TransportDisplayTest
java -cp build/test com.morrovia.android.TripCalendarTest
java -cp build/test com.morrovia.android.WorkspaceNavTest
java -cp build/test com.morrovia.android.StaticMapProjectionTest "$ASSETS/map/natural-earth-50m.bin.gz"
java -cp build/test com.morrovia.android.BasicRouteMapViewportTest
java -cp build/test com.morrovia.android.RouteMapInteractionTest
java -cp build/test com.morrovia.android.MapTouchIntentTest
java -cp build/test com.morrovia.android.FirstRunFlowTest
java -cp build/test com.morrovia.android.TourMapExampleTest
java -cp build/test com.morrovia.android.ConnectedBuildTest
javac --release 17 -cp "$ANDROID_JAR" -d build/classes "$JAVA_DIR"/*.java
javac --release 17 -cp "$ANDROID_JAR:build/classes" -d build/test tests/{OwnerTripsGuardTest,AuthVaultTest}.java
java -cp build/test:build/classes com.morrovia.android.OwnerTripsGuardTest
java -cp "build/test:build/classes:$ANDROID_JAR" com.morrovia.android.AuthVaultTest
if [ -n "${TRANSPORT_JSON_JAR:-}" ]; then
  test -s "$TRANSPORT_JSON_JAR"
  javac --release 17 -cp "build/classes:$TRANSPORT_JSON_JAR:$ANDROID_JAR" -d build/test "$JAVA_DIR/TransportReadModel.java" "$JAVA_DIR/OverviewReadModel.java" "$JAVA_DIR/ItineraryReadModel.java" tests/{TransportReadModelTest,OverviewReadModelTest,ItineraryReadModelTest,PersonalPlanTest,RouteMapReadModelTest,ActivityInventoryReadModelTest,ActivityPhotoTransportTest,MobileActivityAddTest,StaysReadModelTest,StayChoicesReadModelTest,StayPlanJournalTest,TransportMarkTest}.java
  java -cp "build/test:build/classes:$TRANSPORT_JSON_JAR" com.morrovia.android.TransportReadModelTest
  java -cp "build/test:build/classes:$TRANSPORT_JSON_JAR" com.morrovia.android.OverviewReadModelTest
  java -cp "build/test:build/classes:$TRANSPORT_JSON_JAR" com.morrovia.android.ItineraryReadModelTest
  java -cp "build/test:build/classes:$TRANSPORT_JSON_JAR:$ANDROID_JAR" com.morrovia.android.PersonalPlanTest
  java -cp "build/test:build/classes:$TRANSPORT_JSON_JAR" com.morrovia.android.RouteMapReadModelTest
  java -cp "build/classes:build/test:$TRANSPORT_JSON_JAR" com.morrovia.android.ActivityInventoryReadModelTest
  java -cp "build/classes:build/test:$TRANSPORT_JSON_JAR" com.morrovia.android.ActivityPhotoTransportTest
  java -cp "build/classes:build/test:$TRANSPORT_JSON_JAR:$ANDROID_JAR" com.morrovia.android.MobileActivityAddTest
  java -cp "build/classes:build/test:$TRANSPORT_JSON_JAR" com.morrovia.android.StaysReadModelTest
  java -cp "build/classes:build/test:$TRANSPORT_JSON_JAR" com.morrovia.android.StayChoicesReadModelTest
  java -cp "build/classes:build/test:$TRANSPORT_JSON_JAR:$ANDROID_JAR" com.morrovia.android.StayPlanJournalTest
  java -cp "build/classes:build/test:$TRANSPORT_JSON_JAR:$ANDROID_JAR" com.morrovia.android.TransportMarkTest
fi
"$BT/d8" --release --min-api 33 --lib "$ANDROID_JAR" --output build/dex $(find build/classes -name '*.class')
if [ -d app/src/main/res ]; then
  "$BT/aapt2" compile --dir app/src/main/res -o build/compiled-res.zip
  "$BT/aapt2" link -o build/resources.apk -I "$ANDROID_JAR" --manifest app/src/main/AndroidManifest.xml -A "$ASSETS" --auto-add-overlay -R build/compiled-res.zip
else
  "$BT/aapt2" link -o build/resources.apk -I "$ANDROID_JAR" --manifest app/src/main/AndroidManifest.xml -A "$ASSETS"
fi
test -s build/dex/classes.dex
if [[ -n "$source_revision" && -z "$source_clean" && "$source_revision" == "$(git rev-parse HEAD 2>/dev/null || :)" && -z "$(git status --porcelain --untracked-files=normal 2>/dev/null || printf 'status-unavailable')" ]]; then
  python3 - "$source_revision" <<'PY'
import sys
sys.dont_write_bytecode = True
from pathlib import Path
from qa_device import file_hash
with Path("build/qa-compile.txt").open("w", encoding="ascii") as receipt:
    for field in (sys.argv[1], file_hash(Path("build/resources.apk")), file_hash(Path("build/dex/classes.dex"))):
        receipt.write(field + "\n")
PY
fi
printf '%s\n' "Native activity compiled and resources linked. No release APK assembled."

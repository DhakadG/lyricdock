#!/usr/bin/env bash
# A side-by-side beta: "LyricDock Test" (com.you.lyricdock.test), installable next to the real app. For machines without
# the Android SDK or the release key (Linux; releases stay with release.ps1). Needs: java 17+, aapt, zipalign, apksigner,
# python3, curl.   scripts/build-test-apk.sh 1.8.35 out.apk
# Leaves out "Music from other apps" (PlayerWatch): Play Protect refuses APKs from a browser or file manager that declare a
# notification listener. The beta follows the Spotify account instead. LYRICDOCK_TEST_FULL=1 keeps it, for installing with adb.
# https://developers.google.com/android/play-protect/warning-dev-guidance
# LYRICDOCK_TEST_KEY: the keystore to sign with (made when missing). Updates only install over a build with the same key.
set -euo pipefail
ver=${1:?version} apk=$(realpath -m "${2:?output apk}")
root=$(cd "$(dirname "$0")/.." && pwd)
tools=${LYRICDOCK_TOOLS:-$HOME/.cache/lyricdock-tools} key=${LYRICDOCK_TEST_KEY:-$tools/test.jks}
app=$root/android/app/src/main out=$root/android/build/test pkg=com.you.lyricdock.test
jdk=$(java -XshowSettings:properties -version 2>&1 | sed -n 's/.*java\.home = //p')
mkdir -p "$tools" "$(dirname "$apk")"
get() { [ -s "$tools/$1" ] || { curl -fsSL --retry 5 --retry-delay 5 -o "$tools/$1.part" "$2" && mv "$tools/$1.part" "$tools/$1"; }; }
mvn=https://repo1.maven.org/maven2
get android.jar $mvn/org/robolectric/android-all/14-robolectric-10818077/android-all-14-robolectric-10818077.jar
get websocket.jar $mvn/org/java-websocket/Java-WebSocket/1.5.7/Java-WebSocket-1.5.7.jar
get slf4j.jar $mvn/org/slf4j/slf4j-api/2.0.6/slf4j-api-2.0.6.jar
get r8.jar https://storage.googleapis.com/r8-releases/raw/8.7.18/r8lib.jar

rm -rf "$out" && mkdir -p "$out/gen" "$out/classes" "$out/libs"
IFS=. read -r a b c <<< "$ver"
# The package changes, the classes don't: every relative name (".MainActivity") is spelled out first. aapt's own renaming
# misses activity-alias targetActivity, and Android then refuses the whole APK ("problem parsing the package").
python3 - "$app/AndroidManifest.xml" "$out/AndroidManifest.xml" $pkg "$ver" $((a * 10000 + b * 100 + c)) "${LYRICDOCK_TEST_FULL:-}" << 'PY'
import re, sys
src, dst, pkg, ver, code, whole = sys.argv[1:]
s = open(src).read()
s = re.sub(r'(android:(?:name|targetActivity)=")\.', r'\1com.you.lyricdock.', s)
s = s.replace('android:label="LyricDock', 'android:label="LyricDock Test')
s = s.replace('<manifest ', f'<manifest package="{pkg}" android:versionCode="{code}" android:versionName="{ver}" ', 1)
if not whole:
    s, n = re.subn(r'<service\s+android:name="com\.you\.lyricdock\.PlayerWatch".*?</service>', '', s, flags=re.S)
    assert n == 1, 'PlayerWatch not found in the manifest'
open(dst, 'w').write(s)
PY
aapt package -f -m -J "$out/gen" --custom-package com.you.lyricdock -M "$out/AndroidManifest.xml" -S "$app/res" \
  -A "$app/assets" -I "$tools/android.jar" --min-sdk-version 26 --target-sdk-version 34 -F "$out/base.apk"
mapfile -d '' -t src < <(find "$app/java" "$out/gen" -name '*.java' -print0)
javac -nowarn -g -source 8 -target 8 -cp "$tools/android.jar:$tools/websocket.jar:$tools/slf4j.jar" \
  -d "$out/classes" "${src[@]}"
for l in websocket slf4j; do
  cp "$tools/$l.jar" "$out/libs/$l.jar"
  zip -qd "$out/libs/$l.jar" module-info.class 'META-INF/versions/*' || true
done
mapfile -d '' -t classes < <(find "$out/classes" -name '*.class' -print0)
java -cp "$tools/r8.jar" com.android.tools.r8.D8 --release --min-api 26 --lib "$tools/android.jar" --lib "$jdk" --output "$out" \
  "${classes[@]}" "$out"/libs/*.jar
(cd "$out" && zip -q base.apk classes.dex)
zipalign -f -p 4 "$out/base.apk" "$out/aligned.apk"
[ -f "$key" ] || keytool -genkeypair -keystore "$key" -storepass android -keypass android -alias test \
  -dname 'CN=LyricDock Test' -keyalg RSA -keysize 2048 -validity 10000
apksigner sign --ks "$key" --ks-pass pass:android --ks-key-alias test --min-sdk-version 26 --out "$apk" "$out/aligned.apk"
python3 "$root/scripts/check-apk.py" "$apk"

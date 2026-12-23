#!/usr/bin/env bash
# Exercise the exact same pair of Android decoders against platform APIs in ART.
# Run on a separate local emulator with synthetic test data only.
set -euo pipefail
: "${PATCH_REFERENCE:?path to @hot-updater/react-native-1.2.10.tgz}"
: "${PATCH_FIXTURES:?path to patch-bench.mjs output}"
: "${ANDROID_SERIAL:?serial of a disposable arm64 Android emulator}"
: "${ANDROID_HOME:?path to Android SDK}"
[[ "$ANDROID_SERIAL" =~ ^emulator-[0-9]+$ ]]
[[ -f "$PATCH_FIXTURES/android/color.base" ]]
mode=${1:-paired}
[[ "$mode" = paired || "$mode" = cold ]]
sdk="$ANDROID_HOME"
adb=("$sdk/platform-tools/adb" -s "$ANDROID_SERIAL")
[[ "$("${adb[@]}" shell getprop ro.kernel.qemu | tr -d '\r')" = 1 ]]
[[ "$("${adb[@]}" shell id -u | tr -d '\r')" = 2000 ]]
work=$(mktemp -d)
remote=""
cleanup() {
  if [[ "$remote" =~ ^/data/local/tmp/kivri-[a-zA-Z0-9]+$ ]]; then
    "${adb[@]}" shell rm -rf "$remote"
  fi
  rm -rf -- "$work"
}
trap cleanup EXIT
node infra/qa/mobile/patch-control.mjs "$work"
cache=${GRADLE_USER_HOME:-"$HOME/.gradle"}
modules="$cache/caches/modules-2/files-2.1"
set -- "$cache"/wrapper/dists/gradle-9.4.1-*/[a-z0-9]*/gradle-9.4.1/lib
lib=${GRADLE_LIB:-$1}
set -- "$lib"/kotlin-stdlib-[0-9]*.jar
stdlib=$1
set -- "$modules"/com.facebook.react/react-android/0.87.1/*/*-release.aar
unzip -p "$1" classes.jar > "$work/rn.jar"
jars=("$stdlib")
api="$sdk/platforms/android-35/android.jar"
sources=sdk/android/src/main/java/dev/nowpush
for coordinate in org.apache.commons/commons-compress/1.28.0 commons-io/commons-io/2.20.0; do
  for jar in "$modules/$coordinate"/*/*.jar; do
    test -f "$jar"
    jars+=("$jar")
  done
done
classpath=$(IFS=:; echo "${jars[*]}")
java -cp "$lib/*" org.jetbrains.kotlin.cli.jvm.K2JVMCompiler \
  -no-stdlib -no-reflect -jvm-target 17 -classpath "$classpath:$api:$work/rn.jar" -d "$work/test.jar" \
  "$sources/LaunchJournal.kt" "$sources/Assembly.kt" "$sources/HermesPatch.kt" \
  infra/qa/mobile/android-patch.kt "$work/BsdiffPatch.kt" infra/qa/mobile/android-reference.kt \
  infra/qa/mobile/android-cold.kt
cat > "$work/r8.pro" <<'PRO'
-keep class dev.nowpush.Android_referenceKt { public static void main(java.lang.String[]); }
-keep class dev.nowpush.Android_coldKt { public static void main(java.lang.String[]); }
-dontwarn org.jetbrains.annotations.**
-dontwarn org.intellij.lang.annotations.**
PRO
java -cp "$sdk/build-tools/36.0.0/lib/d8.jar" com.android.tools.r8.R8 --release --min-api 26 \
  --lib "$api" --classpath "$work/rn.jar" --pg-conf "$work/r8.pro" \
  --output "$work/bench.jar" "$work/test.jar" "${jars[@]}"
remote=$("${adb[@]}" shell mktemp -d /data/local/tmp/kivri-XXXXXXXX | tr -d '\r')
[[ "$remote" =~ ^/data/local/tmp/kivri-[a-zA-Z0-9]+$ ]]
mkdir "$work/android"
cp "$PATCH_FIXTURES"/android/*.{base,bsdiff,json} "$work/android"
"${adb[@]}" push "$work/android" "$work/bench.jar" "$remote/" >&2
"${adb[@]}" shell chmod 400 "$remote/bench.jar"
if [[ "$mode" = cold ]]; then
  # Each process exits before the next one starts. Reverse order each pair.
  "${adb[@]}" shell "cd $remote && export CLASSPATH=$remote/bench.jar && sh -s" <<'ART' | tr -d '\r'
set -eu
for name in label skipped catalog; do
  for i in $(seq 1 60); do
    order="kivri hot-updater"
    if [ $((i % 2)) -eq 0 ]; then order="hot-updater kivri"; fi
    for engine in $order; do
      app_process /system/bin dev.nowpush.Android_coldKt "$PWD" "$name" "$engine" "$i"
    done
  done
done
ART
  exit
fi
for series in 1 2 3; do
  "${adb[@]}" shell "CLASSPATH=$remote/bench.jar app_process /system/bin dev.nowpush.Android_referenceKt $remote $remote/$series" \
    | tr -d '\r' | awk -v run="$series" -F, '$1=="android" {print run "," $0; count++} END {exit (count!=360)}'
done

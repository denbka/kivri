#!/bin/sh
# JVM check using a local React Native AAR, Android SDK sources and Gradle's Kotlin compiler.
# Run from the repository root. No app, device, build downloads or user files are needed.
set -eu
work=$(mktemp -d)
trap 'rm -r "$work"' EXIT
sdk=${ANDROID_HOME:-"$HOME/Library/Android/sdk"}
cache=${GRADLE_USER_HOME:-"$HOME/.gradle"}
rn=${RN_VERSION:-0.87.1}
set -- "$cache"/wrapper/dists/gradle-9.4.1-*/[a-z0-9]*/gradle-9.4.1/lib
lib=${GRADLE_LIB:-$1}
set -- "$lib"/kotlin-stdlib-[0-9]*.jar
stdlib=$1
set -- "$cache"/caches/modules-2/files-2.1/com.facebook.react/react-android/"$rn"/*/*-release.aar
unzip -p "$1" classes.jar > "$work/rn.jar"
mkdir "$work/classes"

# Run the platform's org.json on a stock JDK, omitting Android-only annotations.
for src in "$sdk"/sources/android-"${ANDROID_SOURCES_API:-35}"/org/json/*.java; do
  sed -E '/^import (static )?(android|libcore)\./d; /@(SystemApi|UnsupportedAppUsage)/d; s/@(NonNull|Nullable) //g;' \
    "$src" > "$work/$(basename "$src")"
done

# Stub only AtomicFile I/O for the JVM. The journal and SHA-256 checks run unmodified.
cat > "$work/AtomicFile.java" <<'JAVA'
package android.util;
import java.io.*;
import java.nio.file.*;
public class AtomicFile {
    private final File path, tmp;
    public AtomicFile(File path) { this.path = path; tmp = new File(path + ".tmp"); }
    public byte[] readFully() throws IOException {
        try (FileInputStream in = new FileInputStream(path)) { return in.readAllBytes(); }
    }
    public FileOutputStream startWrite() throws IOException { return new FileOutputStream(tmp); }
    public void finishWrite(FileOutputStream s) throws IOException {
        s.close();
        Files.move(tmp.toPath(), path.toPath(), StandardCopyOption.ATOMIC_MOVE);
    }
    public void failWrite(FileOutputStream s) throws IOException { s.close(); tmp.delete(); }
}
JAVA
javac -d "$work/classes" "$work"/*.java
classpath="$work/classes:$stdlib:$work/rn.jar"
set --
entry=dev.nowpush.Android_patchKt
if [ -n "${PATCH_FIXTURES:-}" ]; then
  modules="$cache/caches/modules-2/files-2.1"
  for name in org.apache.commons/commons-compress/1.28.0 commons-io/commons-io/2.20.0; do
    for jar in "$modules/$name"/*/*.jar; do
      test -f "$jar" || { echo "Missing $name in Gradle cache"; exit 1; }
      classpath="$classpath:$jar"
    done
  done
  set -- sdk/android/src/main/java/dev/nowpush/HermesPatch.kt infra/qa/mobile/android-patch.kt
  if [ -n "${PATCH_REFERENCE:-}" ]; then
    node infra/qa/mobile/patch-control.mjs "$work"
    set -- "$@" "$work/BsdiffPatch.kt" infra/qa/mobile/android-reference.kt
    entry=dev.nowpush.Android_referenceKt
  fi
fi
java -cp "$lib/*" org.jetbrains.kotlin.cli.jvm.K2JVMCompiler \
  -no-stdlib -no-reflect -jvm-target 17 -classpath "$classpath" -d "$work/test.jar" \
  sdk/android/src/main/java/dev/nowpush/LaunchJournal.kt \
  sdk/android/src/main/java/dev/nowpush/Assembly.kt infra/qa/mobile/android-journal.kt "$@"
java -cp "$work/test.jar:$classpath" dev.nowpush.AndroidJournal "$work"
if [ -n "${PATCH_FIXTURES:-}" ]; then
  java -cp "$work/test.jar:$classpath" "$entry" "$PATCH_FIXTURES" "$work"
fi

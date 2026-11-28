#!/usr/bin/env bash
# Gradle kullanmadan APK derler.
# Gerekenler: JDK 17 veya üstü, Android SDK (build-tools + platforms), python3, zip.
#   ANDROID_HOME=/yol/sdk scripts/build_apk.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="$ROOT/build"
APK="$OUT/ViceWorldMobile-Lite.apk"
VERSION_NAME="${VERSION_NAME:-0.1.0}"
VERSION_CODE="${VERSION_CODE:-1}"
MIN_SDK=24
TARGET_SDK=34
KEYSTORE="${KEYSTORE:-$ROOT/signing/viceworld.keystore}"
KEY_PASS="${KEY_PASS:-android}"

die() { echo "HATA: $*" >&2; exit 1; }

SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
[ -n "$SDK" ] && [ -d "$SDK" ] || die "Android SDK bulunamadı (ANDROID_HOME tanımlayın)."
BUILD_TOOLS="$(find "$SDK/build-tools" -mindepth 1 -maxdepth 1 -type d 2>/dev/null | grep -E '/[0-9]+\.[0-9]+\.[0-9]+$' | sort -V | tail -1 || true)"
PLATFORM="$(find "$SDK/platforms" -mindepth 1 -maxdepth 1 -type d 2>/dev/null | grep -E '/android-[0-9]+$' | sort -V | tail -1 || true)"
[ -n "$BUILD_TOOLS" ] || die "build-tools bulunamadı: $SDK/build-tools"
[ -n "$PLATFORM" ] || die "platform bulunamadı: $SDK/platforms"
for tool in javac keytool python3 zip; do
	command -v "$tool" >/dev/null || die "$tool bulunamadı."
done
echo "build-tools: $BUILD_TOOLS"
echo "platform:    $PLATFORM"
javac -version

python3 "$ROOT/scripts/make_assets.py" --check

rm -rf "$OUT/gen" "$OUT/classes" "$OUT/dex" "$OUT/res.zip" "$OUT/unsigned.apk" "$OUT/aligned.apk" "$APK" "$APK.idsig"
mkdir -p "$OUT/gen" "$OUT/classes" "$OUT/dex"

echo "== Kaynaklar"
"$BUILD_TOOLS/aapt2" compile --dir "$ROOT/app/res" -o "$OUT/res.zip"
"$BUILD_TOOLS/aapt2" link -o "$OUT/unsigned.apk" \
	-I "$PLATFORM/android.jar" \
	--manifest "$ROOT/app/AndroidManifest.xml" \
	-A "$ROOT/app/assets" \
	--java "$OUT/gen" \
	--min-sdk-version "$MIN_SDK" \
	--target-sdk-version "$TARGET_SDK" \
	--version-code "$VERSION_CODE" \
	--version-name "$VERSION_NAME" \
	--debug-mode \
	"$OUT/res.zip"

echo "== Java"
mapfile -t sources < <(find "$ROOT/app/java" "$OUT/gen" -name '*.java' | sort)
javac -Xlint:-options -encoding utf-8 -source 8 -target 8 -bootclasspath "$PLATFORM/android.jar" -d "$OUT/classes" "${sources[@]}"

echo "== Dex"
mapfile -t classes < <(find "$OUT/classes" -name '*.class' | sort)
"$BUILD_TOOLS/d8" --lib "$PLATFORM/android.jar" --min-api "$MIN_SDK" --output "$OUT/dex" "${classes[@]}"
(cd "$OUT/dex" && zip -q -j "$OUT/unsigned.apk" classes*.dex)

echo "== Hizalama ve imza"
"$BUILD_TOOLS/zipalign" -f -p 4 "$OUT/unsigned.apk" "$OUT/aligned.apk"
if [ ! -f "$KEYSTORE" ]; then
	echo "Yeni geliştirme imza anahtarı üretiliyor: $KEYSTORE"
	mkdir -p "$(dirname "$KEYSTORE")"
	keytool -genkeypair -keystore "$KEYSTORE" -storepass "$KEY_PASS" -keypass "$KEY_PASS" \
		-alias viceworld -keyalg RSA -keysize 2048 -validity 10000 \
		-dname "CN=Vice World Mobile (gelistirme),O=ViceWorld,C=TR"
fi
"$BUILD_TOOLS/apksigner" sign --ks "$KEYSTORE" --ks-pass "pass:$KEY_PASS" --key-pass "pass:$KEY_PASS" \
	--ks-key-alias viceworld --out "$APK" "$OUT/aligned.apk"
"$BUILD_TOOLS/apksigner" verify --verbose --print-certs "$APK"
"$BUILD_TOOLS/zipalign" -c -p 4 "$APK"

echo "== Sonuç"
"$BUILD_TOOLS/aapt2" dump badging "$APK"
ls -l "$APK"
sha256sum "$APK"

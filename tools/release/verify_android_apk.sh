#!/usr/bin/env bash
# Verify an exported APK exactly as Godot wrote it. Nothing here rewrites it.
#
#   verify_android_apk.sh --abi arm64-v8a [--baseline-profile] APK
#
# - zipalign -c -P 16 -v 4: stored .so files sit on 16 KB page boundaries
#   (Android 15+ / 16 KB page devices). Godot 4.7.2's non-Gradle export
#   DEFLATE-compresses lib/*.so and sets extractNativeLibs=true, so the
#   installer extracts them and -P 16 has nothing to reject. The zip-level
#   check below still fails if a future template stores a .so off a page.
# - zipalign -c -v 4: every stored entry is 4-byte aligned.
# - apksigner verify --verbose: signature verifies, v2 and v3 schemes present.
# - --baseline-profile: assets/dexopt/baseline.prof(m) from the release
#   template are still in the APK (no post-export stripping).
# - Manifest: extractNativeLibs, SDK levels, and the native-code ABI list.
set -euo pipefail

abi=""
want_profile=0
apk=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --abi) abi="$2"; shift 2 ;;
    --baseline-profile) want_profile=1; shift ;;
    -*) echo "unknown option $1" >&2; exit 2 ;;
    *) apk="$1"; shift ;;
  esac
done
if [[ -z "$apk" || -z "$abi" ]]; then
  echo "usage: verify_android_apk.sh --abi arm64-v8a|x86_64 [--baseline-profile] APK" >&2
  exit 2
fi
if [[ ! -s "$apk" ]]; then
  echo "$apk is missing or empty" >&2
  exit 1
fi
if [[ -z "${ANDROID_HOME:-}" ]]; then
  echo "ANDROID_HOME is required" >&2
  exit 1
fi

tool() {
  find "$ANDROID_HOME/build-tools" -type f -name "$1" | sort -V | tail -n 1
}
zipalign="$(tool zipalign)"
apksigner="$(tool apksigner)"
aapt="$(tool aapt)"
aapt2="$(tool aapt2)"
for t in zipalign apksigner aapt aapt2; do
  if [[ -z "${!t}" ]]; then
    echo "$t is missing under $ANDROID_HOME/build-tools" >&2
    exit 1
  fi
done

name="$(basename "$apk")"
echo "== $name"
sha256sum "$apk"

# -P exists in build-tools 35+. Older zipalign cannot run the 16 KB check, so
# fail instead of silently skipping it.
align_help="$("$zipalign" -h 2>&1 || true)"
if ! grep -q -- '-P ' <<<"$align_help"; then
  echo "$zipalign has no -P flag; install build-tools 35 or newer" >&2
  exit 1
fi
log="$(mktemp)"
trap 'rm -f "$log"' EXIT
if ! "$zipalign" -c -P 16 -v 4 "$apk" >"$log" 2>&1; then
  grep -v '(OK' "$log" || true
  echo "$name: zipalign -c -P 16 -v 4 failed" >&2
  exit 1
fi
grep -E '^\s*[0-9]+ lib/' "$log" || true
tail -n 1 "$log"
echo "zipalign -c -P 16 -v 4: ok"
if ! "$zipalign" -c -v 4 "$apk" >"$log" 2>&1; then
  grep -v '(OK' "$log" || true
  echo "$name: zipalign -c -v 4 failed" >&2
  exit 1
fi
tail -n 1 "$log"
echo "zipalign -c -v 4: ok"

"$apksigner" verify --verbose --print-certs "$apk" | tee "$log"
for scheme in "v2 scheme (APK Signature Scheme v2): true" "v3 scheme (APK Signature Scheme v3): true"; do
  if ! grep -qF "Verified using $scheme" "$log"; then
    echo "$name: apksigner did not report 'Verified using $scheme'" >&2
    exit 1
  fi
done
echo "apksigner verify --verbose: ok"

badging="$("$aapt" dump badging "$apk")"
printf '%s\n' "$badging" | grep -E "^(package|sdkVersion|targetSdkVersion|native-code):"
if ! grep -qx "native-code: '$abi'" <<<"$badging"; then
  echo "$name: native-code is not exactly '$abi'" >&2
  exit 1
fi
manifest="$("$aapt2" dump xmltree --file AndroidManifest.xml "$apk" 2>/dev/null)"
extract="$(sed -n 's/.*extractNativeLibs([^)]*)=\(true\|false\).*/\1/p' <<<"$manifest" | head -n 1)"
echo "extractNativeLibs=${extract:-unset}"

python3 - "$apk" "$abi" "${extract:-unset}" "$want_profile" << 'PY'
import struct
import sys
import zipfile

apk, abi, extract, want_profile = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4] == "1"
PAGE = 16384
problems = []
with zipfile.ZipFile(apk) as z, open(apk, "rb") as raw:
    names = set(z.namelist())
    libs = [i for i in z.infolist() if i.filename.startswith("lib/") and i.filename.endswith(".so")]
    if not libs:
        problems.append("no native libraries")
    for info in libs:
        if not info.filename.startswith(f"lib/{abi}/"):
            problems.append(f"{info.filename} is outside lib/{abi}/")
        raw.seek(info.header_offset)
        header = raw.read(30)
        name_len, extra_len = struct.unpack("<HH", header[26:30])
        data = info.header_offset + 30 + name_len + extra_len
        stored = info.compress_type == zipfile.ZIP_STORED
        print(f"{info.filename} {'stored' if stored else 'deflated'} offset={data} page16k={data % PAGE == 0}")
        if stored and data % PAGE:
            problems.append(f"{info.filename} is stored but not 16 KB aligned")
        if not stored and extract == "false":
            problems.append(f"{info.filename} is compressed but extractNativeLibs=false")
    for entry in ("classes.dex", "resources.arsc", "AndroidManifest.xml", "assets/_cl_"):
        if entry not in names:
            problems.append(f"missing {entry}")
    profiles = sorted(n for n in names if n.startswith("assets/dexopt/"))
    print("dexopt:", " ".join(profiles) if profiles else "none")
    if want_profile:
        for entry in ("assets/dexopt/baseline.prof", "assets/dexopt/baseline.profm"):
            if entry not in names:
                problems.append(f"missing {entry} (the release template ships it)")
            elif z.getinfo(entry).file_size == 0:
                problems.append(f"{entry} is empty")
    if z.testzip() is not None:
        problems.append("zip CRC check failed")
if problems:
    for p in problems:
        print(f"{apk}: {p}", file=sys.stderr)
    raise SystemExit(1)
print("zip layout: ok")
PY
echo "== $name verified"

#!/usr/bin/env bash
# Build the macOS notification helper as a universal (arm64 + x86_64) binary.
#
# The helper posts a legacy NSUserNotification under the Script Editor bundle
# identifier, so macOS attributes it like the existing osascript path. The custom
# icon comes from the private _identityImage key. The plugin ships the built
# binary in src/macos/bin/, so end users need neither Xcode nor a signing identity.
#
# Requires the macOS command line tools (swiftc, clang, lipo, codesign).
set -euo pipefail
cd "$(dirname "$0")"

OUT="$(cd .. && pwd)/bin/dsh-attentive-notify"
PLIST="$PWD/Info.plist"
BUILD="$PWD/build"
mkdir -p "$BUILD" "$(dirname "$OUT")"

export TMPDIR="$BUILD/tmp"
export CLANG_MODULE_CACHE_PATH="$BUILD/clang-cache"
mkdir -p "$TMPDIR" "$CLANG_MODULE_CACHE_PATH"

for arch in arm64 x86_64; do
  echo "building $arch"
  clang -c BundleIdentifierHook.m \
    -target "$arch-apple-macosx14.0" \
    -fobjc-arc \
    -o "$BUILD/hook-$arch.o"
  swiftc -O -suppress-warnings \
    -target "$arch-apple-macosx14.0" \
    main.swift "$BUILD/hook-$arch.o" \
    -import-objc-header BundleIdentifierHook.h \
    -framework AppKit -framework Foundation \
    -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist -Xlinker "$PLIST" \
    -o "$BUILD/helper-$arch"
done

lipo -create -output "$OUT" "$BUILD/helper-arm64" "$BUILD/helper-x86_64"
codesign --force --sign - --timestamp=none "$OUT"
echo "built $OUT"
file "$OUT"

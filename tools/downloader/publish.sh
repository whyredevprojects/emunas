#!/usr/bin/env bash
# Builds the downloader as one self-contained, trimmed file per platform, into tools/downloader/dist/:
#
#   Shiurim-Downloader-Windows.exe          win-x64
#   Shiurim-Downloader-Windows-ARM.exe      win-arm64
#   Shiurim-Downloader-Mac-AppleSilicon.zip osx-arm64  (zipped to keep the executable bit)
#   Shiurim-Downloader-Mac-Intel.zip        osx-x64
#   Shiurim-Downloader-Linux.zip            linux-x64
#   SHA256SUMS.txt
#
# Usage: tools/downloader/publish.sh [rid ...]   (default: all five)
# DOWNLOADER_VERSION=1.2.3 sets the program's version (the release workflow passes the tag's).
# Needs the .NET 10 SDK and zip. Runs from any directory. No code-signing certificate is used (see
# README.md); on a Mac the Mac files get the ad-hoc signature macOS requires, elsewhere a warning.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
project="$here/src/EmunasDownloader.csproj"
dist="$here/dist"
work="$here/dist/.work"

rids=("$@")
if [ ${#rids[@]} -eq 0 ]; then rids=(win-x64 win-arm64 osx-arm64 osx-x64 linux-x64); fi

asset_name() {
  case "$1" in
    win-x64) echo "Shiurim-Downloader-Windows.exe" ;;
    win-arm64) echo "Shiurim-Downloader-Windows-ARM.exe" ;;
    osx-arm64) echo "Shiurim-Downloader-Mac-AppleSilicon.zip" ;;
    osx-x64) echo "Shiurim-Downloader-Mac-Intel.zip" ;;
    linux-x64) echo "Shiurim-Downloader-Linux.zip" ;;
    *) echo "unknown runtime: $1" >&2; return 1 ;;
  esac
}

rm -rf "$dist"
mkdir -p "$dist"
for rid in "${rids[@]}"; do
  asset="$(asset_name "$rid")"
  out="$work/$rid"
  echo "== $rid -> $asset"
  dotnet publish "$project" -c Release -r "$rid" --self-contained true -o "$out" -p:PublishSingleFile=true -p:PublishTrimmed=true \
    ${DOWNLOADER_VERSION:+"-p:Version=$DOWNLOADER_VERSION"} --nologo -v quiet
  rm -f "$dist/$asset"
  case "$rid" in
    win-*)
      cp "$out/EmunasDownloader.exe" "$dist/$asset"
      ;;
    *)
      # Inside the zip: one executable named for people, mode 755.
      mkdir -p "$out/zip"
      cp "$out/EmunasDownloader" "$out/zip/Shiurim-Downloader"
      chmod 755 "$out/zip/Shiurim-Downloader"
      if [[ "$rid" == osx-* ]]; then
        # Apple Silicon refuses to run a binary without a signature, even an ad-hoc one. Only a Mac can
        # make one here (codesign); the release workflow builds the Mac files on a macOS runner.
        if command -v codesign > /dev/null; then
          codesign --force --sign - "$out/zip/Shiurim-Downloader"
          codesign --verify --verbose "$out/zip/Shiurim-Downloader"
        else
          echo "WARNING: $asset has no ad-hoc signature (no codesign on this machine); Apple Silicon Macs will not start it." >&2
          echo "         Build the Mac files on a Mac, or use the release workflow." >&2
        fi
      fi
      (cd "$out/zip" && zip -q -X "$dist/$asset" Shiurim-Downloader)
      ;;
  esac
  ls -l "$dist/$asset"
done
rm -rf "$work"

if command -v sha256sum > /dev/null; then sum=(sha256sum); else sum=(shasum -a 256); fi
(cd "$dist" && "${sum[@]}" Shiurim-Downloader-* > SHA256SUMS.txt)
echo "== $dist"
ls -l "$dist"

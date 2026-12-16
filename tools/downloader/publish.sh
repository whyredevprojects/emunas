#!/usr/bin/env bash
# Builds both downloaders as one self-contained, trimmed file per platform, into tools/downloader/dist/:
#
#   The window (gui/), for everyone:
#     Shiurim-Downloader-Windows.exe                  win-x64
#     Shiurim-Downloader-Windows-ARM.exe              win-arm64
#     Shiurim-Downloader-Mac-AppleSilicon.zip         osx-arm64  ("Shiurim Downloader.app")
#     Shiurim-Downloader-Mac-Intel.zip                osx-x64
#     Shiurim-Downloader-Linux.zip                    linux-x64  (zipped to keep the executable bit)
#   The console program (src/), for scripts and servers:
#     Shiurim-Downloader-Console-<same names>
#   SHA256SUMS.txt
#
# Usage: tools/downloader/publish.sh [rid ...]   (default: all five)
# DOWNLOADER_VERSION=1.2.3 sets the programs' version (the release workflow passes the tag's).
# Needs the .NET 10 SDK and zip. Runs from any directory. No code-signing certificate is used (see
# README.md); on a Mac the Mac files get the ad-hoc signature macOS requires, elsewhere a warning.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
dist="$here/dist"
work="$here/dist/.work"
export AVALONIA_TELEMETRY_OPTOUT=1

rids=("$@")
if [ ${#rids[@]} -eq 0 ]; then rids=(win-x64 win-arm64 osx-arm64 osx-x64 linux-x64); fi

platform_name() {
  case "$1" in
    win-x64) echo "Windows" ;;
    win-arm64) echo "Windows-ARM" ;;
    osx-arm64) echo "Mac-AppleSilicon" ;;
    osx-x64) echo "Mac-Intel" ;;
    linux-x64) echo "Linux" ;;
    *) echo "unknown runtime: $1" >&2; return 1 ;;
  esac
}

publish() { # project rid out
  dotnet publish "$1" -c Release -r "$2" --self-contained true -o "$3" -p:PublishSingleFile=true -p:PublishTrimmed=true \
    ${DOWNLOADER_VERSION:+"-p:Version=$DOWNLOADER_VERSION"} --nologo -v quiet
}

adhoc_sign() { # path (file or .app); Apple Silicon refuses unsigned code, even an ad-hoc signature will do
  if command -v codesign > /dev/null; then
    codesign --force --deep --sign - "$1"
    codesign --verify --deep --verbose "$1"
  else
    echo "WARNING: $1 has no ad-hoc signature (no codesign on this machine); Apple Silicon Macs will not start it." >&2
    echo "         Build the Mac files on a Mac, or use the release workflow." >&2
  fi
}

# A minimal macOS app bundle around the window's executable, so it opens from Finder without a Terminal.
make_app() { # executable app-dir
  local app="$2"
  mkdir -p "$app/Contents/MacOS"
  cp "$1" "$app/Contents/MacOS/ShiurimDownloader"
  chmod 755 "$app/Contents/MacOS/ShiurimDownloader"
  cat > "$app/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>Shiurim Downloader</string>
  <key>CFBundleDisplayName</key><string>Shiurim Downloader</string>
  <key>CFBundleIdentifier</key><string>com.emunas.shiurim-downloader</string>
  <key>CFBundleExecutable</key><string>ShiurimDownloader</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>${DOWNLOADER_VERSION:-1.0.0}</string>
  <key>CFBundleVersion</key><string>${DOWNLOADER_VERSION:-1.0.0}</string>
  <key>LSMinimumSystemVersion</key><string>12.0</string>
  <key>NSHighResolutionCapable</key><true/>
</dict>
</plist>
PLIST
}

rm -rf "$dist"
mkdir -p "$dist"
for rid in "${rids[@]}"; do
  platform="$(platform_name "$rid")"
  gui="$work/$rid/gui"
  cli="$work/$rid/cli"
  echo "== $rid"
  publish "$here/gui/EmunasDownloader.Gui.csproj" "$rid" "$gui"
  publish "$here/src/EmunasDownloader.csproj" "$rid" "$cli"
  case "$rid" in
    win-*)
      cp "$gui/ShiurimDownloader.exe" "$dist/Shiurim-Downloader-$platform.exe"
      cp "$cli/EmunasDownloader.exe" "$dist/Shiurim-Downloader-Console-$platform.exe"
      ;;
    osx-*)
      make_app "$gui/ShiurimDownloader" "$gui/zip/Shiurim Downloader.app"
      adhoc_sign "$gui/zip/Shiurim Downloader.app"
      (cd "$gui/zip" && zip -q -r -y -X "$dist/Shiurim-Downloader-$platform.zip" "Shiurim Downloader.app")
      mkdir -p "$cli/zip"
      cp "$cli/EmunasDownloader" "$cli/zip/Shiurim-Downloader-Console"
      chmod 755 "$cli/zip/Shiurim-Downloader-Console"
      adhoc_sign "$cli/zip/Shiurim-Downloader-Console"
      (cd "$cli/zip" && zip -q -X "$dist/Shiurim-Downloader-Console-$platform.zip" Shiurim-Downloader-Console)
      ;;
    *)
      mkdir -p "$gui/zip" "$cli/zip"
      cp "$gui/ShiurimDownloader" "$gui/zip/Shiurim-Downloader"
      cp "$cli/EmunasDownloader" "$cli/zip/Shiurim-Downloader-Console"
      chmod 755 "$gui/zip/Shiurim-Downloader" "$cli/zip/Shiurim-Downloader-Console"
      (cd "$gui/zip" && zip -q -X "$dist/Shiurim-Downloader-$platform.zip" Shiurim-Downloader)
      (cd "$cli/zip" && zip -q -X "$dist/Shiurim-Downloader-Console-$platform.zip" Shiurim-Downloader-Console)
      ;;
  esac
done
rm -rf "$work"

if command -v sha256sum > /dev/null; then sum=(sha256sum); else sum=(shasum -a 256); fi
(cd "$dist" && "${sum[@]}" Shiurim-Downloader-* > SHA256SUMS.txt)
echo "== $dist"
ls -l "$dist"

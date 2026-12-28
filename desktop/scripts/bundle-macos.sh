#!/bin/sh
# Builds tickumami.app. Run from anywhere: desktop/scripts/bundle-macos.sh
set -eu
cd "$(dirname "$0")/.."
cargo build --release
app=target/release/tickumami.app
rm -rf "$app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources" target/release/icon.iconset
cp target/release/tickumami "$app/Contents/MacOS/"
for size in 16 32 128 256 512; do
  sips -z $size $size ../public/icon-512.png --out target/release/icon.iconset/icon_${size}x${size}.png >/dev/null
done
iconutil -c icns target/release/icon.iconset -o "$app/Contents/Resources/icon.icns"
cat > "$app/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>tickumami</string>
  <key>CFBundleIdentifier</key><string>dev.echohello.tickumami</string>
  <key>CFBundleExecutable</key><string>tickumami</string>
  <key>CFBundleIconFile</key><string>icon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.1.0</string>
  <key>LSMinimumSystemVersion</key><string>12.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict></plist>
PLIST
codesign --force --sign - "$app"
echo "$PWD/$app"

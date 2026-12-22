#!/usr/bin/env bash
set -euo pipefail
mkdir -p /work/releases /output
release_source="$(mktemp -d /work/releases/source-XXXXXX)"
cd "$release_source"
tar -xzf /tmp/gide-linux-source.tar.gz
printf '\nInstalling Linux dependencies\n'
yarn install --frozen-lockfile --network-timeout 600000
printf '\nBuilding product extension\n'
yarn --cwd theia-extensions/product build --force
node packaging/verify-extension-build.cjs applications/electron
printf '\nRebuilding native modules for Electron\n'
yarn --cwd applications/electron rebuild
printf '\nBuilding Electron application\n'
yarn --cwd applications/electron build
printf '\nPackaging Linux x86_64 application\n'
yarn --cwd applications/electron package:linux
printf '\nTesting the packaged application\n'
packaged_dir="$(mktemp -d)"
node packaging/extract-appimage.cjs "$release_source"/applications/electron/dist/*.AppImage "$packaged_dir/squashfs-root"
node packaging/smoke-headless.cjs "$packaged_dir/squashfs-root/governed-ide"
Xvfb :99 -screen 0 1280x800x24 -nolisten tcp >/tmp/gide-xvfb.log 2>&1 &
xvfb_pid=$!
trap 'kill "$xvfb_pid" 2>/dev/null || true' EXIT
export DISPLAY=:99
for ((attempt = 0; attempt < 100; attempt++)); do
    [[ -S /tmp/.X11-unix/X99 ]] && break
    sleep 0.1
done
node packaging/smoke-desktop.cjs "$packaged_dir/squashfs-root/governed-ide" --no-sandbox --disable-gpu
rm -rf "$packaged_dir"
cp applications/electron/dist/*.AppImage /output/
sha256sum /output/*.AppImage > /output/SHA256SUMS

# Linux / NixOS release packaging

The desktop application is built for Linux x86_64 in a separate Linux environment. Do not copy macOS `node_modules`, generated bundles or native bindings into a Linux release.

`linux/Dockerfile` supplies the build dependencies. `linux/build.sh` installs locked dependencies, builds the product extension, rebuilds native modules for Electron, then builds and packages the desktop application. It expects a clean source archive at `/tmp/gide-linux-source.tar.gz` and writes the AppImage to `/output`.

Prepare source archives from application sources, package manifests, the lockfile, build configuration, patches and licenses only. Exclude projects, workspaces, credentials, application data, caches and build outputs. On macOS use `COPYFILE_DISABLE=1`, exclude `._*`, and disable extended attributes when creating archives.

The `nixos` directory supplies a pinned flake, package definition, launcher and recipient instructions. Place the completed AppImage beside these files as `Governed-IDE-x86_64.AppImage`. Verify the AppImage's desktop/icon filenames before evaluating the wrapper, generate relative SHA256 checksums, and archive this bundle for distribution.

The Nix wrapper supplies Linux runtime dependencies and a CPU Ollama installation. Model weights are downloaded on the recipient's machine; they are not shipped with the application. No user projects or credentials belong in the release.

The same installed executable supports `--headless`; see [the common launcher](launcher/README.md). Release packaging installs a standalone Node runtime and both application profiles. Headless release checks run without a display before the desktop check.

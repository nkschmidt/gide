# Linux desktop release

Create a clean source archive with `packaging/linux/source-archive.sh /tmp/gide-linux-source.tar.gz`. It includes the Electron workspace and product extension, excluding generated files, unrelated workspace applications, local projects and dependencies. This avoids installing test drivers belonging to other applications.

Build `Dockerfile` for `linux/amd64`, create a container from it, and copy this archive to `/tmp/gide-linux-source.tar.gz`. Extract it into `/work/source`, then run `/work/source/packaging/linux/build.sh`. Successful builds place the AppImage in `/output`.

The pipeline extracts into a new build directory for each release, so old workspace applications and compiled files cannot leak into a later build. It forces a fresh extension compilation and resolves every declared frontend, backend and Electron-main module before bundling. Missing requires inside try/catch must not silently become external dependencies. After packaging, it extracts the AppImage filesystem without executing its runtime and starts the actual packaged executable with `--headless` and no display. It checks loopback HTTP serving and clean shutdown, then starts the same executable under Xvfb in desktop mode. The check requires a live backend, a connected frontend and the project creation screen, then closes the application. Testing uses an isolated temporary home and no user credentials. Root container test flags are supplied only to the test process and are not defaults in the release.

The Nix bundle uses `packaging/nixos` with its pinned lock file. Record actual completed checks in `BUILD-INFO.txt` and regenerate release checksums after replacing the AppImage.

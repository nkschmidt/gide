## GIDE 0.4.11 — repository lifecycle cleanup

- **Complete disconnection:** removing a repository stops and waits for its active analysis, clears its saved architecture context, index entry and derived context caches, then disconnects its registration.
- **Preserved work:** source checkouts, conversations, tool results, ChangeSets, approvals and execution history remain saved. Other connected repositories retain their analysis and context.
- **Safe concurrent operations:** lifecycle leases prevent late context publication from restoring removed data. Reconnecting the same folder creates a fresh connection identity and cannot reuse an old analysis execution or snapshot.
- **Module-owned cleanup:** repository lifecycle participants stop producers and clean their own data through shared interfaces. Failed cleanup can be retried; unexpected files or links are preserved rather than recursively deleted.

### Updating

Close the previous IDE instance before replacing the application. No data migration or compatibility implementation is added. Existing history and settings remain saved.

### Kernel verification

All 441 local tests passed, including nine repository lifecycle tests covering active analysis cancellation, concurrent publication, reconnection, cleanup retries and preservation of source files and history. Platform packages additionally run the release checks described below.

### Downloads

Choose `macos-arm64` for Apple Silicon, `macos-x64` for Intel Mac, `linux-x64.AppImage` for Linux, `windows-x64.exe` for Windows, or the `nixos-x86_64.tar.gz` wrapper bundle for NixOS. macOS requires 13.5 or newer.

Installers are unsigned; macOS packages are not notarized. OS trust prompts are expected. See the README for source builds and installation instructions. Model weights download on first launch and are not embedded in installers. On Linux and Windows, install/start Ollama separately; the NixOS wrapper supplies a CPU installation. Claude, Docker and GitHub CLI are optional external dependencies for their corresponding integrations.

### Desktop and server mode

Run the installed executable normally for desktop mode, or add `--headless --port 8080` for browser access. Headless defaults to loopback. Remote use needs a trusted tunnel or authenticated HTTPS gateway; the IDE backend does not provide built-in user authentication. Dictation audio is processed on the connected IDE host.

### Verification and limitations

Each published platform package must pass standalone headless startup/HTTP/shutdown, desktop frontend/backend startup, and native speech-helper execution checks. `BUILD-INFO-*` records the build host, source commit, and checks performed. SHA-256 digests are in `SHA256SUMS`.

The NixOS archive includes a pinned wrapper around the tested Linux package; its CI job does not boot a NixOS desktop or verify a running keyring. Linux secrets require an unlocked Secret Service session. Platform startup checks do not replace testing microphones, GPU acceleration, providers and external tools on the recipient's machine.

Storage formats are evolving in this preview. Back up existing project data before upgrading; old unsupported formats are not automatically migrated.

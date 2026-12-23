## GIDE 0.4.4 — preserve analysis when connecting repositories

- **Analyze only new repositories:** adding or removing another repository preserves the saved context of existing checkouts. Project analysis schedules only repositories without saved context.
- **Independent research runs:** checkout identity is captured by the research service itself and shared by job lookup, continuation and publication. Unrelated connection changes do not cancel active work or invalidate its publication. Research waiting for a user response is reused instead of duplicated.
- **Targeted invalidation:** replacing or disconnecting the analyzed checkout still invalidates its old run. Source freshness remains a separate check, so code changes stay visible without hiding unrelated repository context.
- **Existing context remains available:** snapshots are checked against their registered canonical checkout, rather than a project-wide connection-list revision. Stored analysis is retained; no additional copy of the memory is introduced.

### Upgrading from 0.4.0–0.4.3

**No database reset or migration is required.** Install 0.4.4 over your current 0.4.x version and keep application data, chats, project context and schedules. Close the previous IDE instance before replacing the application. Previously saved context becomes available when its original checkout is still connected; adding another repository does not require analyzing the others again.

### Upgrading from 0.3.0

**Upgrades from 0.3.0 cross the database-format change introduced in 0.4.0. Older task history is not automatically migrated.** A database in an unsupported format is rejected rather than silently converted or discarded.

Before opening 0.4.x:

1. Close every desktop and headless IDE instance.
2. Back up `~/.governed-ide/runtime/tasks.sqlite`, including `tasks.sqlite-wal` and `tasks.sqlite-shm` if present. On Windows the default directory is `%USERPROFILE%\.governed-ide\runtime`. If `GOVERNED_IDE_DATA_DIR` is set, use its `runtime` directory instead.
3. Move those task-database files into your backup directory, outside the active runtime directory. The IDE creates a fresh task database on its next launch.

Keep the backup to access earlier history with the matching older application. The new task list starts empty. Do not remove repository directories, project files, tool definitions or the other runtime databases; this reset concerns the task database only. Back up the full application data directory before changing stored data if uncertain which files belong to it.

### Downloads

Choose `macos-arm64` for Apple Silicon, `macos-x64` for Intel Mac, `linux-x64.AppImage` for Linux, `windows-x64.exe` for Windows, or the `nixos-x86_64.tar.gz` wrapper bundle for NixOS. macOS requires 13.5 or newer.

Installers are unsigned; macOS packages are not notarized. OS trust prompts are expected. See the README for source builds and installation instructions. Model weights download on first launch and are not embedded in installers. On Linux and Windows, install/start Ollama separately; the NixOS wrapper supplies a CPU installation. Claude, Docker and GitHub CLI are optional external dependencies for their corresponding integrations.

### Desktop and server mode

Run the installed executable normally for desktop mode, or add `--headless --port 8080` for browser access. Headless defaults to loopback. Remote use needs a trusted tunnel or authenticated HTTPS gateway; the IDE backend does not provide built-in user authentication. Dictation audio is processed on the connected IDE host.

### Verification and limitations

Each published platform package must pass standalone headless startup/HTTP/shutdown, desktop frontend/backend startup, and native speech-helper execution checks. `BUILD-INFO-*` records the build host, source commit, and checks performed. SHA-256 digests are in `SHA256SUMS`.

The NixOS archive includes a pinned wrapper around the tested Linux package; its CI job does not boot a NixOS desktop or verify a running keyring. Linux secrets require an unlocked Secret Service session. Platform startup checks do not replace testing microphones, GPU acceleration, providers and external tools on the recipient's machine.

Storage formats are evolving in this preview. Back up existing project data before upgrading; old unsupported formats are not automatically migrated.

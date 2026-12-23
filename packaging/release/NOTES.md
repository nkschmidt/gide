## GIDE 0.4.0 — scheduled tasks and extensible execution

- **Scheduled tasks:** describe a job in chat, clarify its timing and delivery, and approve the saved definition. Supported triggers include one-time, fixed intervals, calendar times with time zones, and delays after completion.
- **One task, separate executions:** scheduled jobs keep one sidebar card and isolated execution histories. Jobs run while the IDE backend is running, independently of the project currently open. Missed and overlapping occurrences follow the saved dispatch rules.
- **Edit existing work:** editing opens a conversation on the same scheduled task. The agent reads the saved definition and relevant history, then revises existing tools by canonical ID and exact revision. Editing constraints reject duplicate replacement installations. Pending edits reserve their execution and can be finished explicitly.
- **Explicit unattended permissions:** Tools and MCP preauthorization are configured separately for each job and applied through the common execution policy. Ordinary Ask decisions may be covered; Deny, validation, local review, secret filtering, executable-code consent and workflow reviews remain enforced.
- **Consistent scheduled-task controls:** shared buttons, a styled execution picker and responsive layout replace native controls. Completed scheduled executions keep their transcript without the unrelated New task action.
- **Provider diagnostics:** invalid tool schemas are identified as tool-definition problems rather than suggesting an irrelevant account reconnect. Schedule schemas use provider-compatible unions.
- **Kernel extension boundaries:** task behaviors, action result semantics, workflow availability, artifact readers, environment access and feature guidance are supplied through interfaces. Architecture tests reject concrete application imports inside the kernel. Obsolete single-file preparation and results without workflow dependency revisions are no longer interpreted.

### Upgrading from 0.3.0

**This preview changes the task database format. Older task history is not automatically migrated.** A database in an unsupported format is rejected rather than silently converted or discarded.

Before opening 0.4.0:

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

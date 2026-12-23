## GIDE 0.4.3 — reliable context evidence and Git authentication

- **Correct batch-read evidence:** context reconciliation recognizes successful repository reads from their saved results and verified preparation metadata. A compact chat projection cannot hide valid source evidence. Maintenance guidance lists valid read references and their repository paths.
- **Shared read-result contract:** evidence collection, architecture research, task context and project publication use the same observation reader. File-read failure checks use actual per-file outcomes independently of display fields. Regression tests cover real family calls, invalid evidence, renamed tools, current-source verification and contradictory display metadata.

- **Host Git authentication:** network commands and branch publication share an authentication adapter using the computer's configured Git credential helpers and SSH agent. Repository-defined helpers cannot replace the trusted host configuration; credentials stay out of action reviews.
- **Accurate Git approvals:** standard fetch/pull flags, including `--ff-only`, no longer require a separate unrecognized-flag approval. Existing network and publication policies remain in force.
- **Process reporting:** Git executions preserve their actual exit state, and authentication failures return recovery guidance. Project environment variables cannot override the adapter's protected Git configuration.

- **Validated source indices:** summary generation uses short request-local integer indices constrained to the available evidence. The kernel resolves them back to canonical message/result IDs before saving, reducing citation-copying mistakes without expanding tool schemas with repeated long IDs.
- **Automatic correction:** an invalid summary gets one automatic regeneration from the same evidence with precise validation feedback. Completed tools are not replayed. Persistent invalid output preserves the previous checkpoint and full history; provider failures and cancellation are handled separately.
- **Clear diagnostics:** invalid references, oversized prose and malformed sections are reported separately with field paths. Diagnostic events exclude rejected prose and reference values.
- **Existing work continues:** the fix was verified against the previously failing repository analysis, which saved its next checkpoint and continued in the same task. The core repair path is provider-independent and covered by regression tests.

This release includes the summary and Git fixes prepared for the unpublished 0.4.1 and 0.4.2 releases.

### Upgrading from 0.4.0

**No database reset or migration is required.** Install 0.4.3 over 0.4.0 and keep your existing application data, chats, project context and schedules. Stop the previous IDE instance before replacing the application. Reopen the project and use Continue or resume its analysis if a task is stopped; do not delete the task database for this patch.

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

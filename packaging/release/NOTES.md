## GIDE 0.4.5 — compact task-memory references

- **Correct summary accounting:** the summary token budget measures the compact JSON actually sent to the model. Long internal source identifiers no longer cause an otherwise compact summary to exceed its budget.
- **Shared history references:** model context and task-memory tools use the same execution-local message/result addresses. Full canonical references and original history remain in storage; appending messages and reopening the IDE preserve compact addresses.
- **Exact history retrieval:** compact references retrieve the original messages and full tool results with existing task/project checks. Hidden records, unknown references and the wrong reference kind remain inaccessible. Summary generation never grants permissions or replays completed tools.
- **Configured budgets and recovery:** summarizers receive their actual budget and numeric validation feedback. Genuine oversized content gets a bounded correction attempt while preserving the previous checkpoint. History lookups use one journal snapshot instead of repeatedly loading it during a scan.
- **Verified against the reported task:** its saved summary projects to 2,150 tokens instead of 4,809, with all 119 source references resolving to the same originals. Regression coverage includes persistence, cancellation, concurrent checkpoints, retrieval boundaries and configured budgets.

### Upgrading from 0.4.0–0.4.4

**No database reset or migration is required.** Install 0.4.5 over your current 0.4.x version and keep application data, chats, project context and schedules. Close the previous IDE instance before replacing the application. For a task stopped on `summary (token_budget)`, reopen it and press Continue to retry with compact memory references. Reconnecting a provider or deleting history is unnecessary. Tasks never restart automatically after updating.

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

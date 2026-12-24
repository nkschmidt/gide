## GIDE 0.4.8 — explicit baselines, fresh continuation context and stable chat input

- **Baseline semantics:** repository observers expose the immutable comparison base as `baseCommit`, separately from the work branch and live Git HEAD. Workflow and follow-up context share this projection. Branch preparation and diff results use explicit baseline field names.
- **Continue reassessment:** explicit Continue requests persist their intent and receive bounded context separating historical failures from current-attempt evidence. Successful retries supersede old errors in this view while the original journal stays intact. Current capabilities and observations outrank past model explanations; policies and approvals remain binding.
- **Capability references:** the kernel maps current callable functions to installed tool IDs for step-access requests. Models no longer need to infer IDs from function or method names.
- **Chat editing:** the message field commits text changes through local React state, independently of widget polling and draft persistence. Typing in the middle of a word preserves the native selection instead of moving later characters to the end.
- **Completed task layout:** workflow continuation controls have space above the composer. Closed tasks display history without an extra New task button; the task panel retains task creation.

### Updating

Close the previous IDE instance before replacing the application. No data migration or compatibility implementation is added. Existing history and settings remain saved. Continue requests reassess saved blockers but do not grant permissions or replay completed effects. Model reasoning can still be wrong; current tool evidence remains the source of truth.

### Downloads

Choose `macos-arm64` for Apple Silicon, `macos-x64` for Intel Mac, `linux-x64.AppImage` for Linux, `windows-x64.exe` for Windows, or the `nixos-x86_64.tar.gz` wrapper bundle for NixOS. macOS requires 13.5 or newer.

Installers are unsigned; macOS packages are not notarized. OS trust prompts are expected. See the README for source builds and installation instructions. Model weights download on first launch and are not embedded in installers. On Linux and Windows, install/start Ollama separately; the NixOS wrapper supplies a CPU installation. Claude, Docker and GitHub CLI are optional external dependencies for their corresponding integrations.

### Desktop and server mode

Run the installed executable normally for desktop mode, or add `--headless --port 8080` for browser access. Headless defaults to loopback. Remote use needs a trusted tunnel or authenticated HTTPS gateway; the IDE backend does not provide built-in user authentication. Dictation audio is processed on the connected IDE host.

### Verification and limitations

Each published platform package must pass standalone headless startup/HTTP/shutdown, desktop frontend/backend startup, and native speech-helper execution checks. `BUILD-INFO-*` records the build host, source commit, and checks performed. SHA-256 digests are in `SHA256SUMS`.

The NixOS archive includes a pinned wrapper around the tested Linux package; its CI job does not boot a NixOS desktop or verify a running keyring. Linux secrets require an unlocked Secret Service session. Platform startup checks do not replace testing microphones, GPU acceleration, providers and external tools on the recipient's machine.

Storage formats are evolving in this preview. Back up existing project data before upgrading; old unsupported formats are not automatically migrated.

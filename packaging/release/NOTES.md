## GIDE 0.4.7 — separate approval cards from execution snapshots

- **Core preparation contract:** executors receive their unchanged prepared snapshot. Approval cards are separate persisted data, composed by the runtime and middleware.
- **Fixed PR approval:** adding a project environment no longer causes Git/GitHub pull-request execution to falsely report that its reviewed branch or destination changed. Actual commit, branch and remote changes still invalidate the operation.
- **Shared middleware:** local-model assessments and effective policy risk decorate the approval card without rewriting tool inputs or execution bindings. Review hooks receive detached preparation data.
- **Authorization preserved:** exact approval fingerprints bind the execution snapshot, displayed review, operation semantics, policy, workflow and environment. Environment changes, denied policies, mandatory approval and output protection remain enforced.
- **Regression coverage:** complete-snapshot executors run through environment and middleware approval without mutation; stored preparation and presentation remain separate. Existing Git, Docker, Shell and source-edit state checks are retained.

### Updating

Close the previous IDE instance before replacing the application. This patch adds no migration or compatibility implementation. Keep project settings, task history, repositories and context. If PR publication stopped on a false branch/destination mismatch, reopen the task and Continue so the model can propose a fresh PR action for approval. Completed actions are not replayed and tasks do not restart automatically. This patch does not change IDE workflow templates or project policy inheritance.

### Downloads

Choose `macos-arm64` for Apple Silicon, `macos-x64` for Intel Mac, `linux-x64.AppImage` for Linux, `windows-x64.exe` for Windows, or the `nixos-x86_64.tar.gz` wrapper bundle for NixOS. macOS requires 13.5 or newer.

Installers are unsigned; macOS packages are not notarized. OS trust prompts are expected. See the README for source builds and installation instructions. Model weights download on first launch and are not embedded in installers. On Linux and Windows, install/start Ollama separately; the NixOS wrapper supplies a CPU installation. Claude, Docker and GitHub CLI are optional external dependencies for their corresponding integrations.

### Desktop and server mode

Run the installed executable normally for desktop mode, or add `--headless --port 8080` for browser access. Headless defaults to loopback. Remote use needs a trusted tunnel or authenticated HTTPS gateway; the IDE backend does not provide built-in user authentication. Dictation audio is processed on the connected IDE host.

### Verification and limitations

Each published platform package must pass standalone headless startup/HTTP/shutdown, desktop frontend/backend startup, and native speech-helper execution checks. `BUILD-INFO-*` records the build host, source commit, and checks performed. SHA-256 digests are in `SHA256SUMS`.

The NixOS archive includes a pinned wrapper around the tested Linux package; its CI job does not boot a NixOS desktop or verify a running keyring. Linux secrets require an unlocked Secret Service session. Platform startup checks do not replace testing microphones, GPU acceleration, providers and external tools on the recipient's machine.

Storage formats are evolving in this preview. Back up existing project data before upgrading; old unsupported formats are not automatically migrated.

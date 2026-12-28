## GIDE 0.4.26 — Shell available during project study

- **Study tool selection:** the Development template includes `shell.run` in Study, so the model can inspect installed tools and runtime versions without requesting additional step access.
- **Focused research:** Study guidance limits environment discovery to bounded, non-mutating inspection and keeps Files as the preferred tool for source searches and reads. It does not authorize software installation, application startup or service access merely to inspect the environment.
- **Policies preserved:** Shell continues through the existing Allow/Ask/Deny policies, local script review and mandatory approval rules. Step availability does not bypass execution approval.

### Updating

Close the previous IDE before replacing the application. New projects copy the updated Development template. Existing project workflows and active workflow snapshots are preserved; enable Shell in Study through the Workflow editor as needed. A pending request in an existing task can still be resolved with **Enable and continue**.

### Downloads

Choose `macos-arm64` for Apple Silicon, `macos-x64` for Intel Mac, `linux-x64.AppImage` for Linux, `windows-x64.exe` for Windows, or `nixos-x86_64.tar.gz` for the pinned NixOS wrapper. macOS requires 13.5 or newer.

Model weights and user data are not bundled. Models download locally when configured. On Linux and Windows, install/start Ollama separately; the NixOS wrapper supplies a CPU installation. Claude CLI, Docker and GitHub CLI are optional dependencies for their integrations. macOS packages are not notarized; see the README for OS trust instructions.

### Desktop and server mode

Run normally for desktop mode, or add `--headless --port 8080` for browser access. Headless defaults to loopback. Remote use requires a trusted tunnel or authenticated HTTPS gateway; the backend does not provide built-in user authentication. Dictation is processed on the IDE host. Telegram delivery requires the IDE to remain running.

### Verification

The product and launcher suite contains **718 tests**. Each published platform package additionally runs the suite and checks standalone headless startup/HTTP/shutdown, desktop frontend/backend startup, and native speech-helper execution. `BUILD-INFO-*` records each package's build host and source commit; `SHA256SUMS` records download digests.

The NixOS bundle wraps the tested Linux package; CI does not boot a NixOS desktop or verify its credential service. Linux secrets require an unlocked Secret Service session. Platform startup checks do not replace testing microphones, GPU acceleration, providers and external services on the recipient's machine.

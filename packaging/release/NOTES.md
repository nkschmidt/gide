## GIDE 0.2.0 — governed development, desktop and headless

This early-preview release brings the current GIDE workbench to downloadable native packages.

- Configurable Development and Code Review workflows, review gates, rework dependencies, and continuation within the same durable task.
- IDE-wide tools with method-level project policies, approved TypeScript handlers, shared execution/cancellation, file search and precise edits.
- Project architecture topics, selective task memory, and source-aware context freshness.
- ChatGPT and official Claude CLI connections, project MCP connections, environments and OS-backed secrets.
- Local shell review and output filtering.
- Parakeet TDT 0.6B v3 multilingual voice dictation with confirmed text and a replaceable live tail.
- A single application launcher for desktop and `--headless` web operation.

### Downloads

Choose `macos-arm64` for Apple Silicon, `macos-x64` for Intel Mac, `linux-x64.AppImage` for Linux, `windows-x64.exe` for Windows, or the `nixos-x86_64.tar.gz` wrapper bundle for NixOS. macOS requires 13.5 or newer.

Installers are unsigned; macOS packages are not notarized. OS trust prompts are expected. See the README for source builds and installation instructions. Model weights download on first launch and are not embedded in installers. On Linux and Windows, install/start Ollama separately; the NixOS wrapper supplies a CPU installation. Claude, Docker and GitHub CLI are optional external dependencies for their corresponding integrations.

### Desktop and server mode

Run the installed executable normally for desktop mode, or add `--headless --port 8080` for browser access. Headless defaults to loopback. Remote use needs a trusted tunnel or authenticated HTTPS gateway; the IDE backend does not provide built-in user authentication. Dictation audio is processed on the connected IDE host.

### Verification and limitations

Each published platform package must pass standalone headless startup/HTTP/shutdown, desktop frontend/backend startup, and native speech-helper execution checks. `BUILD-INFO-*` records the build host, source commit, and checks performed. SHA-256 digests are in `SHA256SUMS`.

The NixOS archive includes a pinned wrapper around the tested Linux package; its CI job does not boot a NixOS desktop or verify a running keyring. Linux secrets require an unlocked Secret Service session. Platform startup checks do not replace testing microphones, GPU acceleration, providers and external tools on the recipient's machine.

Storage formats are evolving in this preview. Back up existing project data before upgrading; old unsupported formats are not automatically migrated.

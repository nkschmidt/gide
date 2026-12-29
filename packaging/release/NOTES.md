## GIDE 0.4.29 — Workflow revalidation and reliable approvals

- Separate workflow ordering from result dependencies. Trusted artifact and source fingerprints preserve unchanged dependent results and their approvals; changed inputs require the configured verification and review again. Full reports and historical approval receipts remain saved.
- Add current-step decisions through the shared IDE/Telegram interaction interface. Version-bound approvals do not complete a step, change tool policies or replace required action confirmations. Updated Development and Code Review templates keep research notes separate from the implementation plan.
- Protect concurrent chat drafts during asynchronous workflow validation and reject stale steps, artifacts and approval responses. Explicit evidence bindings cannot silently fall back when their producer is disabled.
- Use the same selected environment profile for tool preparation, policy checks, execution and interaction responses. Docker uses shared execution context and correctly reports native process failures.
- Refine Git command/flag classification and separate remote reads, fetches and integration policies. Shell preflight escalates concrete dangerous operations while ordinary builds, tests and runs follow Allow/Ask/Deny. Known environment secrets remain masked without a second AI output scan.
- Improve Telegram pending-interaction delivery, stale/deleted-message recovery and conversation-level failure isolation. Adjust queued-action spacing in the IDE.

### Updating

Close the IDE before replacing the application. Task history, project policies and recorded workflow snapshots remain intact. New projects receive updated IDE workflow templates; existing project definitions remain independently editable. Running workflows keep their recorded definitions. No storage migrations or compatibility layer are introduced.

### Downloads and verification

Choose `macos-arm64` for Apple Silicon, `macos-x64` for Intel Mac, `linux-x64.AppImage` for Linux, `windows-x64.exe` for Windows, or `nixos-x86_64.tar.gz` for the pinned NixOS wrapper. macOS requires 13.5 or newer.

Release packages run the product/launcher tests and standalone desktop/headless startup checks. `BUILD-INFO-*` records the build host and source commit; `SHA256SUMS` records download digests. NixOS wraps the tested Linux package; CI does not boot a NixOS desktop or verify its keyring service.

Models and user data are not bundled. On Linux and Windows, install/start Ollama separately; the NixOS wrapper supplies a CPU installation. Optional integrations require their CLI tools. macOS packages use an ad-hoc signature and are not notarized; see README for installation details.

For server mode, add `--headless --port 8080`. It binds to loopback by default; remote access requires a trusted tunnel or authenticated HTTPS gateway. Telegram delivery requires the IDE to remain running.

## GIDE 0.4.10 — modular workflows, faster execution and verified result review

- **Verify before approval:** the Development template now runs Implement → Verify → Review result → Commit. Rework invalidates dependent verification and review evidence, so checks and user approval repeat for the updated implementation. New projects receive independent editable copies; existing projects retain their saved definitions.
- **Modular workflow contracts:** result requirements are explicit step settings backed by installed validators. Tool availability no longer adds hidden ChangeSet requirements. Development constraints and repository state live in feature modules rather than the workflow state machine.
- **Model-owned assessments:** acceptance statuses and explanations remain intact when rework makes dependent evidence stale. Independent criteria are preserved. Deferred outcomes remain in scheduled execution history without preventing subsequent runs.
- **Reliable execution outcomes:** typed tool outcomes control barrier dependencies independently from progress metrics. Every call retains policy, revision and approval checks. Shared resource leases allow concurrent reads while conflicting writes wait.
- **Less repeated work:** context reads scope source observation to selected repositories and share snapshots within an invocation. After-action resource declarations avoid full source scans for task-only changes. Reconciliation checks explicitly selected current evidence, including verified file absence.
- **Focused tool results:** search accepts files as well as directories. File metadata reads verify digests or absence without sending content. Git diff defaults to a summary with an explicit patch view; ChangeSets provide plan, notes, metadata and full views through one method.
- **Clearer timing:** history summarization is associated with its run, workflow step and model turn. Timing includes reported provider input, cached-input and output token counts when available.
- **Continuation and chat fixes:** immutable task bases are distinguished from current HEAD, successful retries supersede historical errors in continuation context, chat editing preserves the native caret, and completed task history has no redundant New task button.
- **Fewer unnecessary Git prompts:** recognized read-only branch listing and quiet synchronization flags use their configured policies; unknown flags and mandatory approvals retain their existing controls.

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

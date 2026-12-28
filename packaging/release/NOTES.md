## GIDE 0.4.25 — Isolated task workspaces and clearer approvals

- **Parallel task workspaces:** each task keeps its own Git worktree, files, branch and index across workflow continuations and restarts. Files, Git, Shell, Docker, Node/TypeScript tools and local MCP use the same task view. The shared checkout stays separate; Git refs and history remain shared.
- **Related Tasks:** search and inspect project tasks, then create a linked task with an explicit workflow or ordinary chat, concise context and selected source references. Creation retains normal policies, independent approvals and retry-safe request keys. Open the linked task in IDE or Telegram.
- **Fresh bases before research:** new Development templates use Understand → Verify repository base → Study. The model checks the agreed remote ref and prepares a clean task source view through policy-governed tools. Continuing work retains its original comparison base, branch, commits and edits. Git branch preparation accepts an explicit local or configured remote-tracking base ref without moving the shared local base branch.
- **Current approvals stay visible:** IDE questions and approvals sit above workflow status and the composer; queued actions are compact. Telegram has one editable work message, decision navigation, full folded command/script details and a Pending actions shortcut. Responses use the existing execution and interaction guards; history never republishes live approval buttons.
- **GitHub publication diagnostics:** existing PRs return their actual URLs, with explicit head verification. A successful push and an unconfirmed PR are separate outcomes, with a separate form link and safe typed diagnostics. An uncertain creation is reconciled by reading; creation is not automatically repeated. Capability discovery supplies exact tool-method references without granting step access.
- **Focused file patches and Compose validation:** `files.edit` accepts single-file unified patches through the existing freshness, policy and atomic-write pipeline. Docker Compose config validates bounded repository-local files, environment inputs and include/extends graphs through the same command interfaces.
- **Readable ChangeSet progress:** read-only document presentation distinguishes pending, in progress, implemented, verified done, blocked and deferred items, with evidence. Verify and Review rules assess each item separately; progress updates retain plan approval.
- **Less interruption for context maintenance:** `context.update` defaults to Allow while source references, topic reads, generation checks and task-local staging remain enforced. Project and IDE overrides still support Ask and Deny. Shell is included in Verify's default method selection; its execution policy and local script review are unchanged.
- **Layout fixes:** approval panels use the full content width with spacing above the attention heading. Workflow status remains directly above the chat composer.

- **Windows compatibility:** project metadata rejects symbolic links even where native no-follow flags are unavailable. Docker retains its system Compose plugin location in its bounded process environment.

### Updating

Close the previous IDE before replacing the application. Existing project workflows are not overwritten by updated IDE templates; customize them in the Workflow editor or create a new project to copy the new defaults. Active workflow snapshots and previous approvals remain unchanged. Current-format task history is retained; no legacy migration layer is included.

Task workspaces begin at the connected checkout's committed HEAD. The model establishes the agreed fresh base before research. Uncommitted/ignored files and dependency installations from the shared checkout are not copied automatically. Existing shared-checkout work is not automatically moved into a task workspace; inspect and reconcile it explicitly when continuing older tasks. Workspaces are preserved after task completion.

### Downloads

Choose `macos-arm64` for Apple Silicon, `macos-x64` for Intel Mac, `linux-x64.AppImage` for Linux, `windows-x64.exe` for Windows, or `nixos-x86_64.tar.gz` for the pinned NixOS wrapper. macOS requires 13.5 or newer.

Model weights and user data are not bundled. Models download locally when configured. On Linux and Windows, install/start Ollama separately; the NixOS wrapper supplies a CPU installation. Claude CLI, Docker and GitHub CLI are optional dependencies for their integrations. macOS packages are not notarized; see the README for OS trust instructions.

### Desktop and server mode

Run normally for desktop mode, or add `--headless --port 8080` for browser access. Headless defaults to loopback. Remote use requires a trusted tunnel or authenticated HTTPS gateway; the backend does not provide built-in user authentication. Dictation is processed on the IDE host. Telegram delivery requires the IDE to remain running.

### Verification

The product and launcher suite contains **718 tests**. Each published platform package additionally runs the suite and checks standalone headless startup/HTTP/shutdown, desktop frontend/backend startup, and native speech-helper execution. `BUILD-INFO-*` records each package's build host and source commit; `SHA256SUMS` records download digests.

The NixOS bundle wraps the tested Linux package; CI does not boot a NixOS desktop or verify its credential service. Linux secrets require an unlocked Secret Service session. Platform startup checks do not replace testing microphones, GPU acceleration, providers and external services on the recipient's machine.

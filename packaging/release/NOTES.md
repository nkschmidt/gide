## GIDE 0.4.23 — ChangeSet progress, Telegram and faster execution

- **ChangeSet progress without replanning:** update existing checklist items in a batch, with statuses and actual evidence. Verified items appear as `[x]` in the Markdown file. Progress and execution notes preserve the approved plan revision; changes to its text, scope, order or checklist membership require the normal plan review. Concurrent updates compare both document and plan digests.
- **Workflow improvements:** Development templates distinguish implementation from verification, reopen affected progress during rework and retain temporary publication constraints correctly. Architecture research, planning, implementation, verification and Code Review use source-backed boundary rules. Completed workflows can continue in ordinary chat or another configured workflow within the same task.
- **Telegram conversations:** connect a private project bot with a permitted user ID, one topic per task, Tasks/New task navigation, locally transcribed voice notes, questions, approvals and continuation controls. Current decisions take priority over the latest 20 messages; older history loads separately. Tool details use compact, expandable formatting without echoing Telegram-origin messages.
- **Responsive history and task list:** IDE chats open with the latest 20 messages and automatically load earlier pages near the top while retaining the scroll position. Compact task rows distinguish model activity from required user action. Tool execution separates Queued, Preparing and Running from actual local model review.
- **Batch Shell:** submit an operations array with optional dependencies. The local model assesses the complete batch once. Policies and concrete mandatory-approval reasons still apply, and results remain separate for each operation. The numeric risk scale and Minimum risk setting are removed; there is no post-execution AI output filtering.
- **Faster local assessment and model context:** the default local reviewer is Qwen3 4B Instruct. Shared inference coordination, warm-up, bounded caching, detailed Timing metrics, compact context projections, provider continuation and improved history summarization reduce repeated work. Local benchmark tooling includes an offline, sanitized script corpus; its finite results are not a general safety guarantee.
- **Tool consistency:** Git read classification handles commands such as `git grep` and combined flags more accurately. Shared execution interfaces retain policies, approvals, cancellation and action history. Updated orange Focus branding is included.

### Updating

Close the previous IDE instance before replacing the application. IDE workflow templates are copied when a project is created; existing project workflow customizations are not overwritten automatically. The new progress method must be selected in the relevant steps of an existing custom workflow. Development templates include it in branch preparation, implementation, verification, commits and publication; Code Review reads and checks the original plan without modifying it.

Storage formats are evolving in this preview. No legacy migration layer is included. Back up project data before upgrading; an unsupported configuration may need to be recreated or reviewed in Settings. Existing task history is not used to grant new tool permissions.

### Downloads

Choose `macos-arm64` for Apple Silicon, `macos-x64` for Intel Mac, `linux-x64.AppImage` for Linux, `windows-x64.exe` for Windows, or `nixos-x86_64.tar.gz` for the pinned NixOS wrapper. macOS requires 13.5 or newer.

Model weights and user data are not bundled. Models download locally when configured. On Linux and Windows, install/start Ollama separately; the NixOS wrapper supplies a CPU installation. Claude CLI, Docker and GitHub CLI are optional dependencies for their integrations. macOS packages are not notarized; see the README for installation and OS trust instructions.

### Desktop and server mode

Run normally for desktop mode, or add `--headless --port 8080` for browser access. Headless defaults to loopback. Remote use requires a trusted tunnel or authenticated HTTPS gateway; the backend does not provide built-in user authentication. Dictation is processed on the IDE host. Telegram delivery requires the IDE to remain running.

### Verification

All **617 local tests passed**, including approval-preserving progress, concurrent updates, content-change invalidation, method policies and workflow selection. Each published platform package additionally passes standalone headless startup/HTTP/shutdown, desktop frontend/backend startup, and native speech-helper execution checks. `BUILD-INFO-*` records the build host and source commit; `SHA256SUMS` records download digests.

The NixOS bundle wraps the tested Linux package; CI does not boot a NixOS desktop or verify its credential service. Linux secrets require an unlocked Secret Service session. Platform startup checks do not replace testing microphones, GPU acceleration, providers and external services on the recipient's machine.

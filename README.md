<div align="center">

# GIDE

### An IDE where AI work follows your process.

A development workbench with explicit workflows, durable project memory, and tools governed by your policies. Built on Eclipse Theia.

[Download a release](https://github.com/nkschmidt/gide/releases/latest) · [Build from source](#build-from-source) · [Architecture](#architecture) · [Documentation](#documentation)

</div>

---

GIDE turns an AI conversation into a traceable development task. Connect your repositories, build an architectural map of the project, and work through a process you can inspect and change. The model proposes and executes work; GIDE owns task state, permissions, approvals, memory, and execution.

A task can move from **Development → Code Review → another configured workflow** without losing its conversation or evidence. Completing a task preserves its history and closes its composer.

> **Early preview.** Storage formats and interfaces are evolving. Desktop packages are currently unsigned and macOS packages are not notarized. Keep a backup of important project data before trying a new release. Consult each release's verification notes for tested platforms.

## What you can do

| Capability | How it works |
| --- | --- |
| **Work across repositories** | Connect several Git repositories to one project while keeping project memory and task artifacts separate from source checkouts. |
| **Schedule recurring work** | Keep one scheduled task with isolated execution histories. Use one-time, interval, calendar or completion-based schedules while working in any project. Workflow reviews and tool approvals remain in effect. |
| **Follow an editable process** | Development and Code Review templates become independent project workflows. Configure step dependencies, review gates, available tools, rework targets, and workflow continuations. |
| **Keep useful project memory** | Analyze architecture, functional modules, services, and conventions into searchable topics. The model retrieves relevant topics when needed; the kernel tracks source changes and memory freshness. |
| **Use governed tools** | Installed code owns immutable built-in definitions; custom tools are installed IDE-wide. Both expose named methods. Projects inherit policies and can override Allow / Ask / Deny decisions. Workflow steps expose only their selected methods to the model. |
| **Extend the tool catalog** | Add command tools or propose TypeScript handlers. Review and approve a definition before installation; handlers execute in separate processes through the shared execution lifecycle. |
| **Inspect real execution** | Observe, cancel, and review tool runs through common execution interfaces. Timing separates model, context, policy, and execution costs. File tools support bounded reads, batched ripgrep search, and precise replacements without sending whole files through model context. |
| **Keep work moving** | Independent read tools can run in parallel after individual policy and approval checks. ChatGPT text streams into the chat; progress detection pauses repetitive work instead of imposing a fixed model-turn limit. |
| **Connect models and MCP servers** | Use ChatGPT or Claude through the official Claude CLI. Configure project MCP connections, authentication, and approval policies in Settings. GIDE retains control of its workflow and tool lifecycle. |
| **Manage environments and secrets** | Give project environments meaningful descriptions so the model can select one for a tool invocation. Secret values use the OS credential store and are filtered from external model output. |
| **Review shell scripts before running** | A local model assesses execution effects and potential sensitive output before running. Allow permits ordinary builds, tests and local runs. Only concrete dangerous-operation findings with input evidence require approval; uncertainty alone does not. Shell output has no post-execution AI scan or redaction; known environment secrets remain masked. |
| **Dictate locally** | Parakeet TDT 0.6B v3 transcribes multilingual speech. Confirmed words and a replaceable tentative tail appear in the composer; you can stop, edit, and send. Silero filters non-speech audio. |
| **Choose desktop or browser access** | The same installed executable opens an Electron desktop window or serves the web IDE with `--headless`. |

## Install a release

Download the package for your OS and CPU from [GitHub Releases](https://github.com/nkschmidt/gide/releases/latest).

| Platform | Package | Start |
| --- | --- | --- |
| macOS 13.5+, Apple Silicon | `macos-arm64.dmg` or `.zip` | Drag **Governed IDE.app** to Applications and open it. |
| macOS 13.5+, Intel | `macos-x64.dmg` or `.zip` | Install the Intel build in Applications. |
| Linux x86_64 | `.AppImage` | Make it executable, then run it. An AppImage-compatible system/FUSE setup is required, or extract the image first. |
| Windows x64 | `.exe` installer | Run the installer and open Governed IDE. |
| NixOS x86_64 | `nixos-x86_64.tar.gz` | Extract it and run `./run.sh`; the archive includes a pinned Nix wrapper. |

Unsigned packages can trigger OS trust prompts. Review the release source and checksums before granting permission. On macOS, explicit approval may be required in **System Settings → Privacy & Security**. Windows may show a SmartScreen warning. These packages do not contain a publisher certificate.

Release assets include `SHA256SUMS`. Verify a downloaded file against its listed digest; for example, use `shasum -a 256` on macOS, `sha256sum` on Linux, or `Get-FileHash -Algorithm SHA256` in PowerShell.

### Updating

Close every IDE instance before replacing the application. Existing project workflow definitions remain customizable copies; new IDE templates do not overwrite them. Active workflow instances retain their snapshots and approvals. This preview supports current storage formats without a legacy migration layer; consult the release notes when updating an older installation.

### First launch

1. Create a project and connect one or more Git repositories.
2. Select your model connection in **Settings → Model**. Claude uses the official native Claude Code CLI, installed and signed in on the IDE host.
3. Let local model setup finish; status, progress, and retry are available in the IDE. Parakeet weights download automatically (about 638 MiB). The local review model is a separate, larger download.
4. Analyze the repositories to prepare project context, then start a task in the workbench.

The local review service uses Ollama. On Linux and Windows, install and start Ollama separately; compatible local services are reused. The NixOS wrapper supplies a CPU Ollama installation. Automatic Ollama runtime provisioning is currently available on macOS.

Git, Docker, GitHub CLI, and project build tools must be installed separately when their corresponding tools are needed. A packaged IDE includes its Node runtime and native speech helper; it does not require a compiler or a system Node installation.

## One application, two launch modes

The installed executable supports both profiles:

```sh
# Linux
./governed-ide
./governed-ide --headless --port 8080

# macOS
"/Applications/Governed IDE.app/Contents/MacOS/Governed IDE" --headless --port 8080
```

```powershell
# Windows: run from the installation directory
& '.\Governed IDE.exe' --headless --port 8080
```

Open `http://127.0.0.1:8080/` in your browser. Headless mode runs the same kernel on standalone Node without starting Electron or requiring a graphical session.

Projects, repositories, credentials, tools, local models, and speech recognition live on the **IDE host**. For a remote server, use an SSH tunnel or an authenticated HTTPS gateway. The server binds to loopback by default and has no built-in user authentication; `--hostname` explicitly changes its listening interface.

Remote microphone use requires HTTPS and browser permission. Captured audio travels to your connected IDE host for native recognition, never to the external chat model. Linux secret storage requires an unlocked Secret Service session; headless startup itself does not. Provider/MCP loopback authorization callbacks may require additional port forwarding. See [launcher details](packaging/launcher/README.md).

## Build from source

### Prerequisites

- **Node.js 24+**, **Yarn Classic 1.22.22**, and Git.
- **CMake 3.20+** and a C++17 compiler for the native speech helper.
- A Python version supported by `node-gyp` and your compiler toolchain.
- macOS: Xcode Command Line Tools (`xcode-select --install`).
- Windows: Visual Studio Build Tools with **Desktop development with C++** and a Windows SDK. Use a Developer PowerShell/Command Prompt so `cl.exe` is available.
- Linux: native build tools, `pkg-config`, X11/XKB and libsecret development packages, plus Electron runtime libraries. On Ubuntu 22.04 / Debian 12:

```sh
sudo apt-get update
sudo apt-get install build-essential cmake python3 pkg-config \
  libx11-dev libxkbfile-dev libsecret-1-dev \
  libgtk-3-0 libnss3 libasound2 libgbm1
```

### Run the web workbench

```sh
git clone https://github.com/nkschmidt/gide.git
cd gide
npm install --global yarn@1.22.22
yarn install --frozen-lockfile
yarn --cwd theia-extensions/product build
yarn --cwd applications/browser build
yarn browser start --hostname 127.0.0.1 --port 3000
```

Open `http://127.0.0.1:3000/`. The build fetches pinned native speech sources, verifies their checksum, and compiles the helper for the host OS/CPU. Model weights are prepared at application startup, not committed to this repository.

### Run the desktop application

```sh
yarn desktop:build
yarn electron start
```

To use the common headless launcher from a source checkout, also build its standalone browser profile:

```sh
yarn --cwd applications/electron build:headless
yarn electron start --headless --port 8080
```

### Package an installer

Build **on the target OS and architecture**. Native Node modules, the launcher, and Parakeet must match the target; copying macOS dependencies into a Windows or Linux build is not supported.

```sh
yarn desktop:build

# Choose the command for your build host:
yarn --cwd applications/electron package:mac       # macOS Apple Silicon
# Intel Mac: yarn --cwd applications/electron exec electron-builder --mac --x64 --publish never
yarn --cwd applications/electron package:linux     # Linux x86_64
yarn --cwd applications/electron package:windows   # Windows x64
```

Packaging builds both desktop and headless profiles and includes their native dependencies. If your Node installation omits its distribution license, set `GIDE_NODE_LICENSE` to the official matching Node `LICENSE` file before packaging.

[Release automation](.github/workflows/release.yml) builds on native GitHub runners, runs standalone startup checks, and publishes versioned assets and checksums. See [release operations](packaging/release/README.md) and [packaging documentation](packaging/README.md) for Linux/NixOS details.

### Run the checks

```sh
yarn --cwd theia-extensions/product build
yarn --cwd theia-extensions/product test:harness
node --test packaging/launcher/*.test.cjs packaging/verify-extension-build.test.cjs
```

The product suite covers workflow state transitions, approvals, policies, provider adapters, memory freshness, environment handling, MCP, tool execution, and dictation. Release checks also start the **packaged executable**, rather than only checking whether entry files exist.

Git operations use `git.command` with the same execution, policy and approval pipeline as other tools. The workflow model reviews actual diffs against the recorded task base before staging and committing. There is no separate per-file ownership ledger or special commit method.

## Parallel task workspaces

Development tasks use separate Git worktrees: their files, checked-out branches and indexes are independent, while Git history and refs are shared. A task retains its workspace across workflow continuations, ordinary chat and IDE restarts. Files, Git, Shell, Docker and installed Node/TypeScript tools resolve the same task view. Local MCP receives a task working directory and advisory repository roots. Tool policies and approvals still apply.

New workspaces start at the connected checkout's committed HEAD; uncommitted/ignored files and dependency installations are not copied. The model chooses the base/feature branch and dependency setup. The Development template verifies the agreed remote base before Study; existing task comparison anchors stay immutable during continuation. Repository analysis and shared project memory continue to use the original checkout. Workspaces are preserved after task completion; no automatic deletion or migration of existing source changes occurs. See [engine boundaries](docs/ENGINE_BOUNDARIES.md#task-repository-workspaces).

## Related tasks

The **Tasks** tool lets the model search and inspect project conversations and create a linked task with a selected project workflow, or ordinary chat. Creation follows the normal tool policy: **Ask** by default, with configurable **Allow** and **Deny**. The resulting **Open task** action works in the IDE and Telegram.

A linked task receives a concise historical summary and selected public message/result references, not a copy of the entire conversation. It starts with its own workflow approvals, permissions and workspace; source approvals and uncommitted files are not inherited. A stable creation key makes retries return the same task instead of launching duplicates. Historical source context remains available on demand through **Tasks → Get**.

## Telegram task conversations

Connect a private bot in **Settings → Telegram** to use the same project tasks from Telegram. Each task has its own topic, with **Tasks** and **New task** navigation, formatted messages, streamed responses, tool reviews, questions and approval buttons. Voice notes are transcribed locally using the IDE's speech engine. The IDE keeps current questions and approvals beside the composer with a compact queue. Telegram uses an editable work message, full folded details and a **Pending actions** shortcut; older history stays separate. Workflow continuations stay in the same topic, and all tool policies and approvals remain enforced by the task engine.

The bot accepts only the configured personal user ID. Its token stays in the system credential store. The backend must remain running; connections keep working when another project is open, including in headless mode. See [Conversation channels](docs/CONVERSATION-CHANNELS.md) for setup, limits and architecture.

## Architecture

```mermaid
flowchart TB
    UI[Theia workbench / browser / Electron] --> Kernel[GIDE kernel]
    Kernel --> Tasks[Durable tasks and workflow state machine]
    Kernel --> Memory[Project context and task memory]
    Kernel --> Policy[Tool policies and approval lifecycle]
    Kernel --> Providers[Model provider interfaces]
    Providers --> ChatGPT[ChatGPT connection]
    Providers --> Claude[Official Claude CLI adapter]
    Policy --> Execution[Shared execution interfaces]
    Execution --> Builtin[Built-in handlers]
    Execution --> Process[Command and TypeScript processes]
    Execution --> MCP[Project MCP connections]
    Execution --> Middleware[Review and output protection middleware]
    UI --> Speech[Speech interface → native Parakeet process]
    Tasks --> DB[(SQLite)]
    Memory --> Sources[Repository evidence and topic documents]
```

### A task is more than a model session

The kernel owns durable task state and successive workflow instances. A step has prerequisites, a revision, evidence, and optional user approval. Rework invalidates dependent results rather than blindly rerunning every previous step. Workflow continuations retain the task conversation while establishing new execution scopes and approvals.

Task-level acceptance outcomes survive workflow continuations. Reports merge stable criteria with `open`, `met`, `not_verified`, or `deferred` status and evidence references. Rework marks only dependent evidence stale, preserving the model’s assessment and explanation. Manually closing a task with unresolved or stale items requires an explicit acknowledgement of the current revision; it never verifies those items or authorizes deployment. Automatic executions close under their completion policy while preserving partial or deferred outcomes, so unresolved goals do not silently hold the schedule active. Resource comparison snapshots carry a baseline and, when available, a pinned target through explicit workflow input edges, so a review examines the completed implementation even after HEAD moves.

Step `resultChecks` explicitly select installed validators. Tool availability never creates a result requirement. Feature guidance and namespaced workflow state remain outside the state machine; development constraints and Git state are owned by their modules.

The model does not own the state machine. Provider adapters translate model interactions into kernel requests, so changing a provider does not replace the project's process or permission system.

### Tools describe capabilities; policies authorize use

A tool groups related methods under one definition. Implementations and execution mechanisms are separate from project policies. Built-in definitions are immutable; users can change their access decisions. Custom tools can use commands or approved TypeScript handlers in child processes. MCP tools enter through the same governed boundary.

Shared execution interfaces provide observable status, cancellation, bounded results, and durable records. Middleware handles local review and output protection without placing service-specific checks into the kernel. A workflow step selects the methods exposed to the model, reducing context and limiting the available capability set.

Installed executors declare operation effects, affected resources, and optional scheduling capabilities. Independent reads may overlap; mutations and unknown effects remain sequential. An ordered readiness barrier can precede current-step operations in one model response, while reports and user interactions remain separate boundaries. Typed execution outcomes control barrier dependencies; progress metrics do not. A failed barrier cancels dependent operations. A shared resource-lock interface permits concurrent reads and excludes conflicting writes with cancellation and fair ordering. Each call retains its own policy evaluation and approval. Timing includes source observation, after-action work, foreground/background history summarization, input-component costs, transport continuation, batch counts, and reported provider input/cache/output token counts. Provider adapters reuse model catalogs and sessions where supported; exact-prefix incremental requests retain current policies and store no provider-side history. Git diff defaults to a summary with an explicit patch view; ChangeSets expose plan, notes, metadata, or all sections through one method.

### Memory is retrieved, not endlessly replayed

Project context organizes architectural and functional knowledge into discoverable topics backed by repository evidence. Task memory uses the existing durable history, compact summaries, and references to prior steps and tool results. The model can load the relevant evidence instead of receiving every historical message and file on each turn.

The kernel enforces registered source-observation and freshness obligations independently of workflow steps. A workflow cannot silently disable them by removing a memory-update step; current source evidence remains the authority when repository state changes or work is reverted.

Context reads scope work to selected repositories and share one source snapshot within an invocation. After-action resource declarations avoid rescanning source for task-state or artifact-only changes; undeclared effects remain conservative. Reconciliation checks only explicitly selected current evidence. File metadata reads can verify a digest or absence without sending binary data or file content to the model; absence observations cannot create architecture facts.

### Project boundaries and local processes

Built-in file operations validate repository scopes. This is **not an OS sandbox for arbitrary native code**: shell scripts, command tools, custom handlers, and external services run with their host permissions. Their working directory does not isolate the filesystem or network. Preflight review cannot guarantee safe execution or predict every sensitive value printed by a program. Shell results are not scanned or redacted by AI after execution.

### Source map

```text
theia-extensions/product/src/
  browser/              Workbench, project settings, workflow and tool editors
  common/               Typed service, policy, workflow and provider contracts
  node/
    harness/            Task engine, workflow logic, tool execution and persistence
    providers/          Model provider adapters
    model-connections/  Connection and recovery services
    mcp/                Project MCP integration
    speech/             Model provisioning and native recognition interfaces
packaging/
  launcher/             Shared desktop/headless launcher and runtime profiles
  speech/               Native helper, pinned build inputs and browser audio assets
  linux/                Linux build environment and packaging pipeline
  nixos/                Pinned NixOS wrapper
  release/              Cross-platform release orchestration
applications/
  browser/              Web development composition
  electron/             Desktop distribution and packaging configuration
```

## Data and privacy

- IDE settings, shared tool definitions, connections, local runtime caches, and durable task data live under `~/.governed-ide/`.
- Project folders contain project metadata, editable workflow copies, context, repository references, and ChangeSets. Tool definitions are shared by the IDE; project tool policies are independent overrides.
- Secret values use macOS Keychain, Windows Credential Manager, or Linux Secret Service. GIDE does not silently fall back to plaintext secret storage.
- Remote model requests include the task context and permitted tool results; Shell preflight assesses disclosure risk before execution, but Shell results are not scanned or redacted by AI afterward. Known configured environment secrets remain masked; unexpected sensitive output can still reach the provider.
- Speech audio is processed on the IDE host and is not saved as a recording or forwarded to the external chat model.
- User projects, credentials, databases, downloaded models, toolchains, and generated installers are excluded from source control and release source archives.

## Documentation

- [Kernel extension boundaries](docs/ENGINE_BOUNDARIES.md)

- [Task and workflow lifecycle](docs/WORKFLOW-LIFECYCLE.md)
- [Project context and freshness](docs/PROJECT_CONTEXT.md)
- [IDE tool catalog and project policies](docs/IDE_TOOL_CATALOG.md)
- [Tool execution and file operations](docs/TOOL_EXECUTIONS.md)
- [TypeScript tool handlers](docs/TYPESCRIPT_TOOLS.md)
- [Model connections and recovery](docs/MODEL_CONNECTIONS.md)
- [MCP connections](docs/MCP.md)
- [Shell preflight and output handling](docs/SHELL_TOOL.md)
- [Environments and secret storage](docs/ENVIRONMENTS.md)
- [Voice dictation](packaging/speech/README.md)
- [Conversation channels and Telegram](docs/CONVERSATION-CHANNELS.md)
- [Desktop/headless launcher](packaging/launcher/README.md)

## Foundation and license

GIDE is built on [Eclipse Theia](https://theia-ide.org/) and [Theia IDE / Blueprint](https://github.com/eclipse-theia/theia-ide). Upstream documentation is preserved in [docs/THEIA_BLUEPRINT.md](docs/THEIA_BLUEPRINT.md).

See [LICENSE](LICENSE) and [NOTICE.md](NOTICE.md) for licensing and attribution. Native runtimes and model weights carry their respective licenses. Theia is a trademark of the Eclipse Foundation.

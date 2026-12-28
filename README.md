<div align="center">

<img src="theia-extensions/product/src/browser/icons/focus.png" width="88" alt="GIDE focus icon" />

# GIDE

**AI development with a process you control.**

Editable workflows · Project memory · Governed tools · Desktop and headless

[Download](https://github.com/nkschmidt/gide/releases/latest) · [Build from source](#build-from-source) · [Architecture](#architecture) · [Documentation](#documentation)

</div>

GIDE turns a conversation into a durable development task. Connect Git repositories, build a map of their architecture, and let the model work through your project's process. The model decides what to do; the engine maintains task state, checks permissions, collects approvals, records evidence and executes tools.

GIDE is an independent application built on **Eclipse Theia**. This repository contains its product extension, browser and Electron applications, packaging and tests. The upstream Next product, Jenkins release infrastructure and unused launcher/updater extensions are not part of GIDE.

## What it does

| Capability | Behavior |
| --- | --- |
| Multi-repository tasks | Work across connected repositories. Each task has its own persistent Git worktrees, branches, indexes and files. |
| Editable workflows | Development and Code Review templates are copied into new projects. Customize steps, tools, dependencies, reviews, rework and continuations. |
| Continued work | Continue Development, start Code Review or work without a workflow in the same conversation. Create related tasks with selected context through the Tasks tool. |
| Project context | Discover and load architecture topics backed by repository evidence. Task-local updates preserve source freshness; shared memory follows verified source state. |
| ChangeSets | Agree on a saved plan, then track implementation and verification progress without resetting plan approval. |
| Governed execution | Tools and MCP share execution, cancellation, policy and approval interfaces. Independent operations can run together; dependencies and conflicting effects remain ordered. |
| Local Shell review | Inspect batches before execution with a local model. Allow/Ask/Deny and concrete mandatory-approval reasons still apply. Known configured secrets are masked; Shell output has no post-execution AI scan. |
| Custom tools and MCP | Approve TypeScript handlers running in separate processes, or connect project MCP servers with their own authentication and policies. |
| Environments | Define project environment profiles and store secret values through the OS credential service. The model chooses a profile for an invocation. |
| Scheduled tasks | One scheduled task keeps separate executions. Run once, periodically or at calendar times, independently of the project open in the UI while the IDE remains running. |
| Telegram | Use a topic per task with questions, approvals, navigation and locally transcribed voice notes through the same conversation interface. |
| Voice dictation | Local multilingual Parakeet recognition updates the composer as you speak. Edit the text before sending. |
| Timing | Inspect model, context, tool, queue and local-review costs to see where a task spends time. |

Current approvals stay near the composer, separate from chronological history and queued actions. Card headings and action buttons remain visible while long review content scrolls. History loads recent messages first and fetches older pages as you scroll.

## Install a release

Choose your OS and CPU from [GitHub Releases](https://github.com/nkschmidt/gide/releases/latest).

| Platform | Download |
| --- | --- |
| macOS 13.5+, Apple Silicon | `macos-arm64.dmg` or `.zip` |
| macOS 13.5+, Intel | `macos-x64.dmg` or `.zip` |
| Linux x86_64 | `linux-x64.AppImage` |
| Windows x64 | `windows-x64.exe` |
| NixOS x86_64 | `nixos-x86_64.tar.gz`, extract and run `./run.sh` |

On macOS, move **Governed IDE.app** to Applications. On Linux, make the AppImage executable; FUSE support or extraction may be required. Run the installer on Windows.

Packages do not have a publisher certificate; macOS builds use an ad-hoc signature and are not notarized. The OS may require explicit approval, including **System Settings → Privacy & Security** on macOS. Release assets include `SHA256SUMS` and per-platform build information recording the source commit.

Close the IDE before replacing it. Project workflow copies and active workflow snapshots are preserved when templates change; update an existing project's workflow in its editor. This preview supports current storage formats without a legacy migration layer. Read the release notes before upgrading an older installation.

### First launch

1. Create a project and connect repositories.
2. Select a model connection in **Settings → Model**. ChatGPT uses its connection flow; Claude uses the official Claude Code CLI installed and signed in on the IDE host.
3. Wait for local model setup. Progress, readiness and retry are shown in the IDE.
4. Analyze the repositories, then create a task.

Local Shell review uses Ollama. On Linux and Windows, install and start Ollama separately; macOS can provision its runtime, and the NixOS wrapper supplies a CPU installation. Speech weights download locally. Models, credentials and user data are not bundled in installers.

Git, Docker, GitHub CLI and project build tools are separate dependencies when needed. The packaged IDE includes its Node runtime and native speech helper.

## Desktop and headless

The **same executable** opens the desktop UI or serves the browser workbench without a graphical session:

```sh
# Linux
./governed-ide --headless --port 8080

# macOS
"/Applications/Governed IDE.app/Contents/MacOS/Governed IDE" --headless --port 8080
```

```powershell
# Windows, from the installation directory
& '.\Governed IDE.exe' --headless --port 8080
```

Open `http://127.0.0.1:8080/`. Headless binds to loopback by default. Remote use requires a trusted tunnel or authenticated HTTPS gateway; the backend has no built-in user authentication. Tools, repositories, credentials and local inference run on the **IDE host**. Remote microphone access requires HTTPS and browser permission. Linux secret storage requires an unlocked Secret Service session.

See the [launcher documentation](packaging/launcher/README.md).

## Build from source

Use **Node.js 24**, **Yarn Classic 1.22.22**, Git, Python supported by node-gyp, CMake 3.20+ and a C++17 compiler. macOS needs Xcode Command Line Tools; Windows needs Visual Studio C++ Build Tools and a Windows SDK in a Developer shell.

On Ubuntu 22.04, install native and Electron dependencies:

```sh
sudo apt-get update
sudo apt-get install build-essential cmake python3 pkg-config \
  libx11-dev libxkbfile-dev libsecret-1-dev \
  libgtk-3-0 libnss3 libasound2 libgbm1
```

```sh
git clone https://github.com/nkschmidt/gide.git
cd gide
npm install --global yarn@1.22.22
yarn install --frozen-lockfile
```

### Browser development

```sh
yarn build:extensions
yarn browser build
yarn browser start --hostname 127.0.0.1 --port 3000
```

Open `http://127.0.0.1:3000/`.

### Desktop development

```sh
yarn desktop:build
yarn electron start
```

For the source checkout's standalone headless profile:

```sh
yarn electron build:headless
yarn electron start --headless --port 8080
```

### Tests and packaging

```sh
yarn test                   # Compile the product and run product/launcher checks
yarn build                  # Build all maintained applications
yarn clean                  # Remove generated output; keep projects and exported installers
```

Build installers **on the target OS and CPU**. Native dependencies must match the target:

```sh
yarn desktop:build
node packaging/release/build.cjs package
node packaging/release/build.cjs verify
node packaging/release/build.cjs collect
```

The native speech build fetches pinned, checksum-verified sources. Model weights download at runtime. Local packaging needs the official license matching the bundled Node runtime; set `GIDE_NODE_LICENSE` if the installation does not provide it.

Release automation runs tests and launches the **packaged application** in desktop and headless modes. See [release operations](packaging/release/README.md) and [platform packaging](packaging/README.md). NixOS wraps the tested Linux AppImage; CI does not boot a NixOS desktop or verify its keyring service.

## Architecture

```mermaid
flowchart LR
    IDE[IDE chat] --> Conversations[Conversation interface]
    Telegram[Telegram adapter] --> Conversations
    Conversations --> Engine[Task and workflow engine]
    Scheduler[Project-independent scheduler] --> Engine
    Engine --> Providers[Model provider interfaces]
    Providers --> ChatGPT[ChatGPT adapter]
    Providers --> Claude[Claude CLI adapter]
    Engine --> Execution[Execution and policy interfaces]
    Execution --> Tools[Built-in and custom tools]
    Execution --> MCP[MCP adapter]
    Execution --> Review[Local review middleware]
    Engine --> Memory[Context and evidence]
    Engine --> History[(Durable task history)]
```

The engine enforces transitions, permissions, approvals, cancellation and persistence. It does not choose development commands or encode repository-specific architecture rules. The model makes those decisions using editable workflow instructions and project context. Provider and conversation adapters translate protocols without taking ownership of the process.

Tools expose capabilities, effects and affected resources. The common execution layer evaluates policies, binds approvals to reviewed inputs, schedules independent work and records outcomes. An approved custom handler or native process runs with host permissions: a repository working directory is **not OS-level filesystem or network isolation**.

Context is retrieved by topic and source reference instead of replaying every file and tool result on each turn. Original history remains available alongside compact task summaries. Summaries and model review do not grant permissions or prove successful execution.

```text
applications/
  browser/                    Browser development host
  electron/                   Desktop and packaged headless host
theia-extensions/product/      @gide/product
  src/common/                 Shared contracts and semantic conversation documents
  src/browser/                Workbench and settings views
  src/node/harness/           Engine, workflows, tools, providers and persistence
  src/node/conversations/     Conversation service and channel delivery
  src/node/telegram/          Telegram transport and presentation
  src/node/speech/            Local recognition and model setup
  tests/                      Product behavior tests
packaging/                    Launcher, native speech, branding and release checks
configs/                      Shared compiler and lint configuration
scripts/                      Install patches and generated-output cleanup
docs/                         Maintained architecture and feature documentation
```

Three Yarn workspaces are maintained. Theia remains a versioned framework dependency; GIDE's package versions are independent of its upstream version.

## Data and privacy

IDE state, task history, shared tool definitions, credential references and model caches live under `~/.governed-ide/`. Projects contain metadata, workflow copies, context, repository references and ChangeSets. Task worktrees persist across workflow continuations and restarts; refs and Git history remain shared. Uncommitted files and installed dependencies from the connected checkout are not copied automatically.

Secret values use the platform credential service. The remote model receives selected context and permitted tool results. Known configured environment secrets are masked, but preflight cannot predict every sensitive value printed by arbitrary code. Shell output is not scanned or redacted by AI after execution.

User projects, databases, credentials, downloaded models, toolchains and generated installers are ignored by Git. Repository disconnection stops analysis and cleans its context/index/cache while preserving task history and source files.

## Documentation

- [Architecture](docs/ARCHITECTURE.md) and [engine boundaries](docs/ENGINE_BOUNDARIES.md)
- [Workflow lifecycle](docs/WORKFLOW-LIFECYCLE.md)
- [Project context](docs/PROJECT_CONTEXT.md)
- [Tools and policies](docs/IDE_TOOL_CATALOG.md), [execution](docs/TOOL_EXECUTIONS.md) and [TypeScript handlers](docs/TYPESCRIPT_TOOLS.md)
- [Scheduled tasks](docs/SCHEDULED_TASKS.md)
- [Model connections](docs/MODEL_CONNECTIONS.md) and [local inference](docs/LOCAL-INFERENCE.md)
- [MCP](docs/MCP.md), [environments](docs/ENVIRONMENTS.md) and [Shell](docs/SHELL_TOOL.md)
- [Conversation channels and Telegram](docs/CONVERSATION-CHANNELS.md)
- [Speech](packaging/speech/README.md), [launcher](packaging/launcher/README.md) and [releases](packaging/release/README.md)
- [Contributing](CONTRIBUTING.md)

## License and foundation

GIDE is derived from [Theia IDE / Blueprint](https://github.com/eclipse-theia/theia-ide) and uses [Eclipse Theia](https://theia-ide.org/). It is not an Eclipse Foundation product. See [LICENSE](LICENSE) and [NOTICE.md](NOTICE.md) for preserved upstream copyright and attribution. Native dependencies and model weights carry their own licenses. Theia is a trademark of the Eclipse Foundation.

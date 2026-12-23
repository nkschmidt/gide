## GIDE 0.3.0 — faster, observable task execution

- **Streaming chat:** ChatGPT text appears while the response is generated. Providers share a kernel observer interface; Claude CLI currently returns completed text.
- **Parallel tools:** a model response can request multiple tools. Explicitly independent reads run concurrently, with separate policy checks, exact approvals, cancellation and ordered history. Mutations and interactive operations remain sequential barriers.
- **Batched search:** Files.search accepts 1–8 queries in one array, reuses repository inventories and returns bounded results with query IDs and pagination. Context index/get calls can also run in parallel.
- **Timing:** inspect model latency, time to first text, context preparation, policies and tool execution in the workbench.
- **Progress protection:** useful work can continue beyond the former fixed turn limits. Repeated operations without new evidence pause with saved history and explicit continuation.
- **Built-in definition ownership:** installed code supplies schemas, descriptions and bindings through kernel interfaces. Shared storage holds access settings separately, so different IDE versions cannot overwrite each other's built-in contracts. Changed contracts invalidate pending approvals.
- **Smaller context:** compact tool projections retain batch member IDs and errors; unchanged tool registrations are reused while policies are checked fresh.

### Interface and data changes

Files.search now always takes a `queries` array, including for a single query. Custom workflow instructions and handlers using its old single-query shape must be updated. Built-in definitions are no longer loaded from stored JSON. There are no legacy imports, category aliases or relocation migrations. Existing project policy overrides remain authoritative; previously customized IDE defaults stored inside built-in manifests must be reapplied in Settings → Tools. New IDE defaults are stored as access settings only. Back up important project data before upgrading this preview.

### Downloads

Choose `macos-arm64` for Apple Silicon, `macos-x64` for Intel Mac, `linux-x64.AppImage` for Linux, `windows-x64.exe` for Windows, or the `nixos-x86_64.tar.gz` wrapper bundle for NixOS. macOS requires 13.5 or newer.

Installers are unsigned; macOS packages are not notarized. OS trust prompts are expected. See the README for source builds and installation instructions. Model weights download on first launch and are not embedded in installers. On Linux and Windows, install/start Ollama separately; the NixOS wrapper supplies a CPU installation. Claude, Docker and GitHub CLI are optional external dependencies for their corresponding integrations.

### Desktop and server mode

Run the installed executable normally for desktop mode, or add `--headless --port 8080` for browser access. Headless defaults to loopback. Remote use needs a trusted tunnel or authenticated HTTPS gateway; the IDE backend does not provide built-in user authentication. Dictation audio is processed on the connected IDE host.

### Verification and limitations

Each published platform package must pass standalone headless startup/HTTP/shutdown, desktop frontend/backend startup, and native speech-helper execution checks. `BUILD-INFO-*` records the build host, source commit, and checks performed. SHA-256 digests are in `SHA256SUMS`.

The NixOS archive includes a pinned wrapper around the tested Linux package; its CI job does not boot a NixOS desktop or verify a running keyring. Linux secrets require an unlocked Secret Service session. Platform startup checks do not replace testing microphones, GPU acceleration, providers and external tools on the recipient's machine.

Storage formats are evolving in this preview. Back up existing project data before upgrading; old unsupported formats are not automatically migrated.

## GIDE 0.4.6 — thin Git tools and source-based workflow review

- **Ordinary Git commits:** the separate `git.commit_changeset` method and `workflow.edits` file-ownership ledger are removed. Models review actual status and diff against the task base, stage explicit paths and commit through `git.command` under its normal policies and approvals.
- **Consistent source editing:** file edits keep approved scope, per-file content checks, registered repository boundaries and atomic writes. Unrelated changes and files modified through another approved tool no longer trigger blanket ownership errors.
- **Rework and publication:** branch preparation preserves the original task base and revalidates the actual Git snapshot. PR publication reviews and publishes the exact actual commit, without requiring an internal commit receipt or a file ledger. Required publication approval remains in place.
- **IDE defaults:** newly created projects receive the updated Development workflow. Built-in tool definitions remain IDE-owned; project policies inherit and override access rules. Existing customized workflow copies are not silently replaced.
- **Git identity:** local Git commands use safe host author settings with repository identity taking priority. Credentials remain restricted to network operations and do not enter task reviews.

### Updating

Close the previous IDE instance before replacing the application. This release adds no data migration or compatibility implementation for removed methods. Keep task history, repositories and project context. Existing customized workflows that select `builtin.git#commit_changeset` must instead select `builtin.git#command` and `builtin.git#diff`, with instructions to review real diff/status before staging and committing. New projects already receive these defaults. Tasks do not resume automatically after updating.

### Downloads

Choose `macos-arm64` for Apple Silicon, `macos-x64` for Intel Mac, `linux-x64.AppImage` for Linux, `windows-x64.exe` for Windows, or the `nixos-x86_64.tar.gz` wrapper bundle for NixOS. macOS requires 13.5 or newer.

Installers are unsigned; macOS packages are not notarized. OS trust prompts are expected. See the README for source builds and installation instructions. Model weights download on first launch and are not embedded in installers. On Linux and Windows, install/start Ollama separately; the NixOS wrapper supplies a CPU installation. Claude, Docker and GitHub CLI are optional external dependencies for their corresponding integrations.

### Desktop and server mode

Run the installed executable normally for desktop mode, or add `--headless --port 8080` for browser access. Headless defaults to loopback. Remote use needs a trusted tunnel or authenticated HTTPS gateway; the IDE backend does not provide built-in user authentication. Dictation audio is processed on the connected IDE host.

### Verification and limitations

Each published platform package must pass standalone headless startup/HTTP/shutdown, desktop frontend/backend startup, and native speech-helper execution checks. `BUILD-INFO-*` records the build host, source commit, and checks performed. SHA-256 digests are in `SHA256SUMS`.

The NixOS archive includes a pinned wrapper around the tested Linux package; its CI job does not boot a NixOS desktop or verify a running keyring. Linux secrets require an unlocked Secret Service session. Platform startup checks do not replace testing microphones, GPU acceleration, providers and external tools on the recipient's machine.

Storage formats are evolving in this preview. Back up existing project data before upgrading; old unsupported formats are not automatically migrated.

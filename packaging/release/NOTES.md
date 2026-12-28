## GIDE 0.4.28 — Repository cleanup and stable approval controls

- Approval cards keep their heading and action buttons visible while long review content scrolls. Questions use the same presentation; policies, interaction guards and execution approvals are unchanged.
- Removed unused upstream Next applications, launcher/updater extensions, Jenkins infrastructure, old release/signing scripts, duplicate artwork and obsolete Docker recipes.
- Kept the three active Yarn workspaces, simplified build/test/cleanup commands and removed stale compiler references. The standard test command also checks the TypeScript project graph. The private product workspace is now `@gide/product`; framework dependency versions remain pinned independently.
- Updated README, contributor guidance, issue templates, Help links and release documentation for GIDE. Upstream license and attribution notices are preserved.

### Updating

Close the IDE before replacing the application. This cleanup does not change task storage, project workflows, history or policies. No migrations or compatibility layer are introduced.

### Downloads and verification

Choose `macos-arm64` for Apple Silicon, `macos-x64` for Intel Mac, `linux-x64.AppImage` for Linux, `windows-x64.exe` for Windows, or `nixos-x86_64.tar.gz` for the pinned NixOS wrapper. macOS requires 13.5 or newer.

Release packages run the product/launcher tests and standalone desktop/headless startup checks. `BUILD-INFO-*` records the build host and source commit; `SHA256SUMS` records download digests. NixOS wraps the tested Linux package; CI does not boot a NixOS desktop or verify its keyring service.

Models and user data are not bundled. On Linux and Windows, install/start Ollama separately; the NixOS wrapper supplies a CPU installation. Optional integrations require their CLI tools. macOS packages use an ad-hoc signature and are not notarized; see README for installation details.

For server mode, add `--headless --port 8080`. It binds to loopback by default; remote access requires a trusted tunnel or authenticated HTTPS gateway. Telegram delivery requires the IDE to remain running.

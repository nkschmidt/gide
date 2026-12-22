# Governed IDE — NixOS x86_64

This bundle contains the desktop application and a pinned Nix package definition.

## Run

Extract the archive into a directory, open a terminal there, and run:

```sh
./run.sh
```

Nix downloads the required system libraries and a CPU version of Ollama on first launch. The IDE then prepares its local review model and shows progress in the bottom-left status bar. This requires an Internet connection and several GB of free storage. Existing compatible Ollama on localhost is reused.

The local model is downloaded separately; it is not embedded in this archive. CPU inference speed depends on the computer. Existing GPU-enabled Ollama can be used instead by running its local service before starting the IDE.

## Headless web mode

Run `./run.sh --headless --port 8080` to serve the IDE without opening a desktop
window. The default listener is `127.0.0.1`; use a tunnel or authenticated gateway
for remote access. The bundled Node runtime does not need a graphical session.
Secrets still require an unlocked Secret Service session; ordinary backend startup
does not. See `launcher/README.md` in the source distribution for runtime details.

## Install in a Nix profile

```sh
nix --extra-experimental-features 'nix-command flakes' profile install "path:$PWD"
```

Then start `governed-ide` from a terminal or the desktop application menu.

## Credentials and tools

Choose your own ChatGPT connection or Claude connection in Settings → Model. Claude requires the official native Claude Code CLI and its own sign-in on this machine. No accounts, credentials, repositories, projects or task history are included in this bundle.

Secret environment variables use the desktop Secret Service keyring. A running, unlocked service such as GNOME Keyring or a compatible desktop keyring is required. The application does not fall back to storing secrets in plaintext.

Docker, Go, npm and other project-specific tools are separate installations. Only commands available on the recipient's machine can run.

## Verification

`SHA256SUMS` records the release files' checksums. Run `sha256sum -c SHA256SUMS` before installation.

The release check starts the packaged application in Linux x86_64 with a virtual screen and verifies that the backend connects and the project creation screen renders. It also checks the pinned Nix package build.

This is an experimental desktop build. NixOS graphical desktop, keyring integration and GPU behavior should be checked on the recipient's computer.

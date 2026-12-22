# Unified application launcher

The installed executable supports two runtime profiles:

```sh
governed-ide                         # desktop window
governed-ide --headless              # web IDE on http://127.0.0.1:3000
governed-ide --headless --port 8080
```

On macOS, invoke the executable directly from the application bundle:

```sh
"/Applications/Governed IDE.app/Contents/MacOS/Governed IDE" --headless --port 8080
```

On Windows, invoke `Governed IDE.exe --headless --port 8080` from a terminal.

The native entry shim starts the bundled standalone Node runtime and the shared
launcher. The desktop profile starts Electron; the headless profile loads the
ordinary Theia browser backend and serves its browser frontend. Both profiles
use the same product extension and kernel services. The Node profile neither
loads Electron nor starts a window, and does not need X11, Wayland or a desktop
session. No system Node installation is needed after packaging. The bundled Node 24 runtime
requires macOS 13.5 or newer.

`--hostname` explicitly changes the listening interface. The default is loopback;
there is no built-in user authentication in the browser backend. Use an SSH tunnel
or an authenticated HTTPS access gateway for remote access. The launcher does not
open a browser automatically. `--port 0` selects an available port and prints its URL.
Ctrl+C / SIGTERM stop the backend through Theia's contribution lifecycle. A clean
shutdown preserves any already-set failure status and otherwise exits with code 0.

Projects, repositories, task data, commands and models live on the machine running
the application, not the browser client. No working directory is changed by the
launcher. The current OS credential-store implementation remains in use: Linux
secrets require libsecret and an unlocked Secret Service session over D-Bus; a
headless backend itself starts without that service, but secret-dependent tools
report its absence. There is no plaintext fallback. Browser-based provider/MCP
sign-in currently uses a loopback callback on the server; for remote sign-in,
forward that callback port as well as the IDE port. Claude CLI sign-in and local
model installation take place on the server. Linux/Windows can reuse an installed
Ollama; automatic Ollama runtime download is currently macOS-only.

## Build and verification

Build on the target OS and architecture using Node 24+ and the normal desktop
pipeline. A native C compiler is required: `cc` on macOS/Linux, MSVC `cl.exe` from
a Developer Command Prompt on Windows. The standard electron-builder before/after
hooks build the browser profile with Node-native bindings, copy Node and its
license, and install the native entry shim before code signing. The desktop
backend retains its separately built Electron-native bindings. Cross-packaging
with mismatched host/target native runtimes fails explicitly.

If Node was installed without the official distribution's `LICENSE`, set
`GIDE_NODE_LICENSE` to the appropriate license file when packaging.

```sh
yarn --cwd applications/electron build:headless
yarn --cwd applications/electron start --headless --port 8080
node --test packaging/launcher/runtime.test.cjs
node packaging/smoke-headless.cjs /path/to/installed/executable
```

The Linux release pipeline runs the installed executable without DISPLAY or
WAYLAND_DISPLAY before its desktop smoke test under Xvfb. Both checks use isolated
temporary application data and never rely on the source checkout or its modules.

NixOS uses the identical launcher with a Nix-generated profile manifest. Nix supplies
the Node 24 loader and runtime libraries directly for headless mode; the FHS host
is reserved for the desktop profile. This keeps headless startup and shutdown
independent of Bubblewrap and graphical runtime initialization.

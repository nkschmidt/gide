# Project environments and protected process output

Environments belong to a canonical project path, independently of the shared IDE
tool catalog. The Environments page creates named profiles with
purpose descriptions and ordinary/secret variables. The IDE generates internal IDs; users enter only names, descriptions and variables. There is no default profile
and no per-tool profile allowlist. Every profile is available to project
tools. The model chooses a top-level `environment` for each call when profiles exist;
without profiles existing project onboarding and research continue to work.

The model sees a compact profile index. `Environments.list` retrieves a single
profile's variable names/descriptions/secret markers on demand, without any values.
The selected environment and revision appear in action reviews and execution
records. Changes invalidate prepared approvals/plans; running processes retain
their original materialized values. Manual Tools runs have an explicit selector.

## Storage and cross-platform credentials

`EnvironmentRepository` stores profile metadata and ordinary values in the
application SQLite database `runtime/environments.sqlite`, partitioned by project.
It stores only opaque, randomly versioned references for secret variables. Saves
use revision checks and an atomic database compare/update after credential writes.
No project tree files or repository copies are created.

`SecretStore` is an interface. `SystemSecretStore` uses the existing native keytar
backend directly: macOS Keychain, Windows Credential Manager and Linux Secret
Service. It deliberately does not use Theia's in-memory fallback. Unicode values
are chunked below native credential payload limits. The service namespace is
project-specific. Secret values are write-only through the UI/API; existing values
are not returned when editing a profile. Failed keyring access blocks secret
materialization/storage, with a safe error and no plaintext fallback.

Linux needs libsecret and an unlocked Secret Service session over session D-Bus.
Headless systems without a credential service must provide a SecretStore adapter;
this release does not silently substitute an unprotected file store. Automatic
Ollama runtime download remains macOS-specific; installed Ollama is usable on all
three platforms. Windows Shell requires native Git/MSYS2 Bash as documented in
SHELL_TOOL.md. Programs used by a script must exist on that machine.

## Execution interfaces

`EnvironmentResolver` validates a project/profile snapshot and materializes its
values only inside a launch scope. `AsyncLocalStorage` carries the scope through
async execution, never mutating the IDE's global `process.env`. All native launches
merge the same profile overlay, including Shell, separate Node/TS handlers, Docker,
Git CLI and GitHub CLI. Internal Git/repository/context helpers also receive the
profile. Loader variables, executable lookup paths and pinned tool connection
variables remain managed by the host rather than being overridable by a profile.
Profiles have portable size and Unicode constraints; limits fail before launch.

`KnownSecretMasker` and `OutputProtection` are separate from environment resolution.
The former masks supplied values and common JSON/URL/base64 representations. The
latter uses the shared local reviewer after deterministic masking. Both are
pluggable components; environment storage does not implement AI review.

For processes receiving secrets, raw stdout/stderr are buffered rather than
streamed to execution records. They reach observers only after output protection
succeeds. Truncated protected output is withheld, because a cut secret could evade
exact-value replacement. Stop/failed review withhold output; they do not retry an
already executed command. Internal machine-protocol streams (ripgrep JSON and
pinned Docker container IDs) stay internal, rather than being modified before
parsing. Known values are also masked in exported structured tool results.

The core execution observer drops unreviewed direct writes within secret scopes.
Shell's existing local-review middleware defers the local output stage to its
result hook, avoiding duplicate inference; Node/native tools with secret profiles
use the shared process output stage. Normal tools are not given script-risk
settings. Native/TS code still has host user permissions, not OS isolation. Exact
masking and AI review cannot guarantee detection of every transformed secret or
prevent the process itself from transmitting data.

## Local review latency

The installed Qwen model is preloaded in the background during IDE startup. The
status indicator reports warming, and requests retain the model for ten minutes.
Ollama supports [preloading and keep_alive](https://docs.ollama.com/faq).
Thinking is disabled; script summaries have a smaller output budget. Readiness is
a lightweight model-presence check, not another generation. Identical completed
requests have a bounded 30-second memory-only cache; cancelled calls cannot reuse
it. Secret values and inference requests are never cached on disk.

Observed on the development Mac: cold script review about 39 seconds; fresh warm
reviews about 4–13 seconds; repeated cached review about 130 ms; short redaction
about 3.5 seconds. These are measurements, not fixed latency guarantees. Startup
preloading moves cold loading out of the first command when startup has completed.
The 8B model has not been silently replaced with a weaker model for speed.

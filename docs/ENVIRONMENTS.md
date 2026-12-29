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

`ToolEnvironments` is the kernel boundary for profile metadata and scoped callbacks.
`runToolEnvironment` applies the selected snapshot to preparation, middleware,
policy evaluation, execution and guarded interaction responses. Direct task
invocations and manual execution adapters use the same boundary. The executor
snapshot stays separate from presentation metadata and retains its approval binding.

`EnvironmentResolver` validates the project/profile revision before entering a
scope and materializes values through `EnvironmentRepository` and `SecretStore`.
Preparation and execution therefore see the same selected profile. After a pause,
the profile is validated again; an edit rejects the old approval before effects.
Values are not copied into task records. A nested scope may reuse an active scope
only for the same canonical project, profile ID and revision, after revalidation.
The deterministic masked-output publication scope survives that reuse. Another project or
profile gets a separate scope. An invocation without a selected profile clears
any inherited tool scope. New task/model scheduling also starts outside the
creator tool's environment.

`AsyncLocalStorage` isolates concurrent invocations without changing global
`process.env`. Tool scopes end before model calls or scheduling a continuation.
Native launches merge the profile overlay, including Shell, separate Node/TS
handlers, Docker, Git CLI and GitHub CLI. Loader variables, executable lookup
paths and pinned connection variables remain managed by the host. Portable size
and Unicode checks fail before launch.

## Output protection

`KnownSecretMasker` masks configured secret values and common JSON/URL/base64
representations deterministically through the execution scope's masking function. It does not invoke a model. Exported structured
results, including interaction responses, retain valid JSON while known values
are masked in strings and keys.

Process output receiving secrets is buffered before publication to execution
records. Truncated protected output is withheld because an incomplete secret may
evade replacement. Internal protocol streams remain internal rather than being
modified before parsing. Unreviewed direct observer writes are withheld in secret
scopes. These checks do not replay processes or roll back completed effects.

Shell has local preflight review; there is no post-execution AI scan or redaction.
Native/TS code runs with host permissions, not OS isolation. Exact masking cannot
identify every transformed or unexpected sensitive value or stop a process from
transmitting it. See [Shell behavior](SHELL_TOOL.md) and
[local inference](LOCAL-INFERENCE.md) for current review settings and measurements.

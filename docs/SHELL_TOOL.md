# Shell and filesystem boundaries

Shell is an IDE-installed handler with the public method `shell.run`. It uses the
same ToolExecutor contract, method policies, workflow capability selection,
authorization fingerprint, execution lifecycle and cancellation as other tools.
There is no Shell-specific branch in the runtime or external provider adapter.
A workflow can request this method using the existing request-tools interaction;
its presence in Tools does not automatically grant it to every workflow step.

## Run contract

Inputs are a registered repository ID and an inline Bash script (maximum 4 KiB).
The repository, source fingerprint, exact script digest and Bash executable digest
are pinned before review. Source/registration/script/executable changes invalidate
approval. Scripts cannot be launched through a manual process-run shortcut: this
handler requires a task chat.

1. The installed local Qwen model reviews the script through loopback Ollama.
   A bounded structured assessment supplies a low/medium/high risk and a short
   explanation. Failure or invalid JSON blocks preparation.
2. The chat shows that assessment and a collapsible exact script, with Approve
   and Deny visible outside the disclosure. `requiresApproval` prevents an Allow
   policy from skipping confirmation; Deny still blocks execution.
3. After approval, local inference readiness is checked again. Bash runs in a
   separate process with profiles disabled, script supplied through stdin, a
   private temporary home/cache, no inherited credential environment, and a
   two-minute process deadline. Output is bounded to 32 KiB.
4. Raw stdout/stderr are held only in the runner's memory. They are never streamed
   to the execution observer, persisted as results, or returned to the provider.
5. Recognizable credentials are masked locally. Overlapping bounded windows then
   go through the local model, which identifies exact secret substrings. The host
   replaces those substrings; the model cannot rewrite command output. Invalid,
   incomplete, cancelled or failed review withholds the entire result. Only the
   cleaned output enters actions, executions, task memory and external messages.
   Local review has its own bounded timeout and supports Stop.

If cleaning fails after execution, the error explicitly says effects may already
have occurred. The system never retries a script automatically. Stop terminates
the process group; completed filesystem/network effects are not rolled back.

macOS uses installed system Bash, Linux uses installed Bash, Windows uses Git for
Windows/MSYS2 Bash. WSL launchers and PowerShell are not silently substituted.
Missing Bash produces installation guidance. No new runtime is downloaded by this
tool. Bash syntax must itself be portable; the availability of commands used by a
script still depends on the computer.

## What the boundary does and does not guarantee

Files.read now accepts only registered repository paths. Browse/search/find/edit
use registered roots, realpath checks and regular-file checks, reject external
links and hardlinked files, and exclude Git metadata. Dedicated Context,
ChangeSets, Workflow, Tools and Task Memory methods access their own managed
storage rather than exposing arbitrary project/IDE paths. Explicitly retired
policy categories are declared by the implementation and ignored safely; unknown
policy categories still require repair.

Git rejects alternate worktrees/config includes, external handler overrides,
repository-management arguments and escaping path operands. Source fingerprinting
does not read external links or hardlinked worktree files. Docker's explicit host
file operands, contexts and bind mounts are checked against the selected repository,
including existing ancestors of new output files. Host namespaces, devices,
privileged mode, inherited mounts and recursive plugin/Compose configuration are
not supported through this bounded adapter. This does not isolate a Docker daemon
or prove that an existing container/volume contains only repository data. The
Docker connection intentionally reads the user's Docker configuration through its
connection adapter; the model cannot choose arbitrary host config paths.

**A working directory and local AI review are not OS filesystem isolation.** Shell,
custom native/TS handlers, and code executed by Docker have the permissions of
their host/daemon. A script can read outside its working directory. AI safety
review and secret redaction can miss things, including deliberate obfuscation or
prompt injection in output. The approval card discloses this. Strong isolation
would require a separately implemented OS/container execution boundary. Existing
user-installed tools remain the user's responsibility; this change does not add a
global filter to all tool output.

## Policy minimum risk

Risk is a typed part of tool policy, independent of Allow/Ask/Deny. Manifests may
contain `minimumRisk`, mapping access-category IDs to `low`, `medium` or `high`:

```json
{
  "policy": { "run--execute": "ask" },
  "minimumRisk": { "run--execute": "high" }
}
```

This is a manifest fragment. Categories for method groups are prefixed with the
method ID, just like access decisions. Individual method bindings strip the prefix.
Only tools enrolled in a risk-review middleware expose these settings. The local
review middleware contributes risk-policy capabilities and their default floor
to the tool access metadata. Shell opts into that middleware with a high minimum;
there is no Shell/Kubernetes matcher in the runtime. Normal tools have no local
review or risk controls.

The IDE stores the defaults once. Each project stores only its risk overrides,
with the same scope selector and reset behavior as access decisions. Tools exposes
Minimum risk selectors only for built-in and custom methods enrolled in local review. Invalid levels, unknown
categories and invalid project risk documents fail closed. Risk settings participate
in effective definition revisions, so a change invalidates prior approvals.

A tool's review may provide a structured `assessment` (`risk`, `summary`, `model`).
The generic runtime computes `max(policy minimum, assessment)` before persisting
an approval. All required categories compose by their highest minimum. Chat cards
show policy minimum, model assessment, and final risk separately. A model can raise
the final risk, never lower the configured floor. The engine does not infer a
universal semantic guarantee from that floor, and risk does not grant permission
or replace explicit approval requirements. Historical reviews retain their original
assessment; changing policy requires a fresh reviewed action.

## Core middleware pipeline

`ToolMiddlewareRegistry` installs versioned middleware implementations.
`ToolExecutor.middleware` declares the required bindings; installed handler aliases
and method groups retain them. Missing or invalid bindings block registration and
execution. The generic `ToolMiddlewarePipeline` invokes prepare/review hooks before
approval and execution/result hooks inside the shared execution lifecycle. Binding
configuration and middleware version participate in authorization revisions.

`LocalModelReviewMiddleware` owns local inference, risk composition, mandatory
approval, readiness and output redaction. Shell only declares its input argument,
output field and default floor, validates its execution binding, and runs Bash.
It contains no inference calls. There are no tool-name checks in the pipeline.

Protected tool output must return through the result contract. Direct lifecycle
observer output and metadata writes are withheld; only successful result hooks
can publish data. The local review adapter accepts a declared text output field
and strictly typed execution metadata, rejecting unknown/free-text metadata fields.
After cancellation or failed review, raw results/errors are never persisted.
Trusted host handlers must use this contract rather than writing to storage
outside the execution context. Custom code still runs with the previously
disclosed host permissions; this pipeline is not an OS isolation mechanism.

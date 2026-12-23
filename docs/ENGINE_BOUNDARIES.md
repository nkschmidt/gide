# Kernel extension boundaries

The engine controls execution, durable state, workflow transitions and authorization. Installed features describe their capabilities through contracts. `TaskServiceImpl` composes those features; the kernel does not select implementations by tool name or import application modules.

## Dependency direction

```text
Application composition
  ├─ Built-in catalog and development guidance
  ├─ Repository research, context maintenance and ChangeSet artifacts
  ├─ Model, environment and local-review adapters
  └─ Tool implementations and middleware
                 │ implement / register
                 ▼
Kernel contracts and registries
  ├─ TaskRuntime → tasks, runs, actions, interactions and context
  ├─ WorkflowEngine → transitions, evidence and immutable artifact revisions
  ├─ Policy + constraints + execution preauthorization
  ├─ ToolMiddlewarePipeline + ToolExecutionLifecycle + ToolScheduler
  └─ HarnessStore / ModelProviderSource / ToolEnvironments
                 │ implemented by
                 ▼
SQLite, model transports, environment storage and native processes
```

Files in `harness/core` import only core files, common contracts and platform/library dependencies. Concrete modules live outside that directory. Architecture tests enforce this boundary, including dynamic imports.

## Extension contracts

- **TaskBehavior** defines visibility, automatic naming, workflow eligibility and evidence requirements for a registered task kind. Repository analysis registers a system behavior; `RepositoryResearch` owns repository selection and resumption. Non-workflow result hooks cannot replace active workflow transitions. Unknown persisted task kinds fail rather than falling back to chat behavior.
- **TaskIntentDefinition** owns validated entry-point context, instructions and resource-change constraints. Installed implementations report canonical resource IDs, change types and revisions in `OperationAnalysis`. Editing checks successful reads from the current execution and rechecks constraints during approval.
- **ToolResultSemantics** owns compact action presentation, partial failures and bounded handoff receipts. Handler bindings retain these semantics. The runtime persists presentation on action state changes; historical display does not need to infer behavior from a tool name. Canonical full results stay in referenced result storage.
- **workflowAvailability** declares eligibility during workflow selection and between workflows. Names and prefixes never grant availability. Step selections, individual method permissions and current workflow checks still apply.
- **TaskLifecycleParticipant.applies** selects the contexts in which an obligation participates. Observation, post-action handling, instructions, references, progress and completion all use the same applicability rule. Context maintenance owns its research exclusion.
- **WorkflowArtifactSource** reads immutable artifact revisions and scoped targets. `ChangeSetArtifacts` implements the project Markdown policy; the state machine does not instantiate a filesystem document store.
- **ToolEnvironments** exposes profile metadata, snapshots and scoped invocation. The kernel does not access the concrete secret repository. Asynchronous execution context is shared across handlers, native processes, middleware and output recording. `OutputProtection` receives a redactor through composition rather than constructing a local model inside the kernel.
- **ModelGuidance** supplies installed feature instructions. Development instructions and the built-in family catalog belong to application modules. A bare engine remains usable with another catalog and task domain.

## Execution invariants

Standalone user invocations and model tool calls enter the same preparation, workflow scope, intent constraints, policies, approvals, middleware, execution tracking and result path. Parallel execution requires declared shared-read support and verified read-only semantics; mutations, interactions and workflow controls remain barriers. Output review occurs before publishing protected results.

Task identity and execution context remain separate. A schedule edit opens a conversation on the existing identity; it does not create another sidebar task. Reopening an editing conversation repairs its schedule reservation if interruption occurred between the two store writes. Prior execution transcripts remain isolated and readable.

Workflow results carry explicit dependency-revision maps, including an empty map for a root result. Missing maps do not count as current results. Obsolete single-file preparation and result shapes are not interpreted. No migration or compatibility loader is added.

## Task summary validation

Task compaction supplies a non-executable output schema through `TaskSummarizer`. Request-local integer source indices constrain citations without repeating long IDs or expanding large enums across the schema. The adapter resolves indices to canonical message/result IDs before persistence; SQLite references keep their existing format.

The context manager independently validates structure, prose limits, source ownership and token budget. A rejected candidate can be regenerated once from the same evidence with field-path/code feedback. Invalid candidates never replace the checkpoint, grant permission or replay tools. Repeated invalid output stops with specific diagnostics; provider errors and cancellation do not enter the repair loop. Diagnostic events contain field paths and codes, not rejected prose or reference values.

## Verification

`tests/engine-boundaries.test.cjs` checks dependency direction and exercises synthetic task kinds and tools whose names are unknown to the engine. Existing suites cover workflow rework and continuation, source evidence, repository boundaries, provider recovery, middleware, environments, approval invalidation, scheduled execution, persistence, batching and cancellation.

Git authentication belongs to the host adapter. Network Git commands and branch
publication share `GitAuthenticationSource`; the kernel does not select account
providers or credential managers. The adapter imports authentication settings
from explicit system and global Git scopes, resets repository credential helpers,
and preserves the host SSH agent. It never imports unrelated host Git settings,
disables certificate checks, or adds authentication values to action reviews.
An opaque configuration revision binds reviewed network commands to the host
configuration. Explicit native-process environments prevent project variables from
overriding the adapter's Git controls. Local Git reads do not load host credential
settings. Authentication does not grant tool permission: network and publication
policies still apply, and standard flags such as `pull --ff-only` do not require
an additional unrecognized-flag approval.

File-read evidence is derived from canonical saved results and matching prepared
repository metadata. Context reconciliation, task overlays, research and project
publication share that observation reader. UI `readFiles` and presentation
projections never establish source verification or tool failure. The common
file-read result contract is parsed independently of display summaries; actual
file-read outcomes determine partial failure even when UI fields disagree.

Repository analysis is scoped to the individual registered checkout. Saved memory
is selected by repository ID and verified canonical checkout root, with source
freshness checked separately. Adding, removing or reordering other registrations
does not invalidate it. Research starts capture their own checkout identity;
reuse, continuation, job visibility and publication validate that same identity.
Only research for a disconnected or replaced checkout is cancelled. Project-wide
connection-list revisions do not participate in memory validity.

Task-memory references have a canonical storage form and a compact execution-local
view. `TaskReferences` derives message/result addresses from the existing ordered
journal; checkpoints retain canonical evidence IDs and full history remains in its
original storage. Projection and history retrieval share the same resolver.
Appending records preserves addresses, local-only records remain unreadable, and
lookup still checks the task/project boundary. No reference grants tool permission.

Summary budgets measure the compact summary JSON actually placed in model input,
including citation framing. Overall context accounting still measures the complete
wire projection and reserves output capacity. Summarizers receive the configured
budget and numeric validation feedback; canonical identifier length is not charged
as model-visible prose. Invalid content, cancellation or provider errors preserve
the previous checkpoint, and a correction never replays completed tools.

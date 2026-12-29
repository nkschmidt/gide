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

- **ProjectDocumentService / ProjectDocumentProvider** provide read-only views of registered project artifacts. The IDE opener selects a registered presentation; it is not an arbitrary filesystem reader. ChangeSet presentation uses saved model assessments through `ChecklistPresentation`, separating Markdown prose from structured checklist blocks without rewriting the document or its approval identity. The IDE and Telegram render the same status/evidence contract; neither infers completion. Workflow instructions own per-item reconciliation. Progress writes still require the existing active/ready step, approved unchanged plan and tool policy; a document preview or status update cannot approve a pending review.

- **TaskManagement / TaskLauncher / TaskWorkflowCatalog** separate related-task discovery, validated context handoff and durable launch. The Tasks module supplies tool schemas, policy declarations and presentation; the application service receives storage, workflow and launch interfaces. The runtime starts the selected snapshot through its ordinary task execution path, without choosing a workflow or inheriting parent grants. Creation receipts bind a stable key to the source execution and exact request; retries recover an incomplete initial launch without replaying an already submitted run. Selected public references retain content digests; provider-only records never cross this boundary. Historical summaries are user-message data, not system instructions. Shared conversation navigation resolves an existing project task without mutating its execution.

- **TaskBehavior** defines visibility, automatic naming, workflow eligibility and evidence requirements for a registered task kind. Repository analysis registers a system behavior; `RepositoryResearch` owns repository selection and resumption. Non-workflow result hooks cannot replace active workflow transitions. Unknown persisted task kinds fail rather than falling back to chat behavior.
- **TaskIntentDefinition** owns validated entry-point context, instructions and resource-change constraints. Installed implementations report canonical resource IDs, change types and revisions in `OperationAnalysis`. Editing checks successful reads from the current execution and rechecks constraints during approval.
- **ToolResultSemantics** owns compact action presentation, partial failures and bounded handoff receipts. Handler bindings retain these semantics. The runtime persists presentation on action state changes; historical display does not need to infer behavior from a tool name. Canonical full results stay in referenced result storage.
- **workflowAvailability** declares eligibility during workflow selection and between workflows. Names and prefixes never grant availability. Step selections, individual method permissions and current workflow checks still apply.
- **TaskLifecycleParticipant.applies** selects the contexts in which an obligation participates. Observation, post-action handling, instructions, references, progress and completion all use the same applicability rule. Context maintenance owns its research exclusion.
- **WorkflowArtifactSource** reads immutable artifact revisions and scoped targets. `ChangeSetArtifacts` implements the project Markdown policy; the state machine does not instantiate a filesystem document store.
- **ToolEnvironments** exposes profile metadata, snapshots and scoped invocation. The kernel does not access the concrete secret repository. Asynchronous execution context is shared across handlers, native processes, middleware and output recording. Known environment values are masked deterministically through the execution scope; the kernel has no local output-review mode or model redactor.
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

## Task repository workspaces

`TaskWorkspaces` is the execution-facing contract for task directories and repository source views. The Git implementation owns detached worktree allocation, persistent connection identity and validation of Git control-file backlinks. The runtime injects the installed capability into tool and lifecycle contexts; it does not select a base branch, create a feature branch, choose a workflow or publish code.

Repository registration remains the authority for access. A single repository resolver maps logical IDs and `repositories/<id>/…` paths to the task view, so Files, Git, Shell, Docker, local commands and approved TS handlers share that view. Installed-process plans retain a serializable task scope through preparation, approval revalidation, execution and after-action observations. Resource locks use physical workspace roots, allowing independent task copies to run concurrently while keeping conflicting operations serialized. Git command revalidation observes its own index, source and relevant refs rather than invalidating a pending action whenever an unrelated task branch changes.

Workspaces are keyed by project, task and repository, outside the project tree. Their manifests bind the original repository connection and Git metadata identity. They survive workflow continuations, ordinary-chat continuation, executions, IDE restart and task completion. They are not automatically deleted, reset, stashed or rebound when a repository is disconnected or replaced. A missing, tampered or mismatched workspace fails closed and leaves existing files intact. Reconnecting a different repository under the same ID requires a new task; no implicit migration or source import occurs.

Initial views contain the connected checkout's committed HEAD, not its uncommitted changes, ignored files or installed dependency directories. Models choose/check the intended base and prepare dependencies through existing tools. Repository analysis and shared memory publication inspect the original project checkout; unmerged task-worktree updates remain task-local even when a branch is named like the default branch. Branch/base facts follow explicit workflow input edges and explicit conversation-continuation receipts; historical approvals never become new permissions.

Local MCP processes start in the task directory and can request task-specific `roots/list`; HTTP MCP receives the same advisory roots capability. MCP catalogs and prepared calls are scoped to the task, with schema revalidation before execution; one task cannot reuse another task’s prepared call. MCP arguments are not guessed or rewritten. External servers may ignore roots and retain their own filesystem and network permissions, as do executable scripts and handlers. Source separation is not an OS sandbox. Git worktrees also share refs, remotes, object history and stash. Policies, exact approvals, local Shell review and cancellation remain in the common execution pipeline.

Chat repository-file links resolve through the task service before the editor opens them. The project's connected checkout remains unchanged; selecting a task does not switch its branch or replace the project explorer's root.

Development verifies repository bases before Study through an editable `verify-base` workflow step. The model identifies the agreed remote and branch, requests policy-governed fetch/checkout operations, records current evidence and decides whether source findings need reassessment. Continued task baselines remain comparison anchors, independent of upstream movement. The kernel does not fetch, switch, select a remote or rebase. Initial branch preparation may receive an explicit `baseRef` for a configured remote-tracking or local branch; the Git adapter only validates that this ref names the approved base and resolves to the reviewed HEAD. This does not move the shared local base branch or alter recorded continuation state.

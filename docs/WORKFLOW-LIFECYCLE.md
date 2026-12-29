# Task and workflow lifecycle

A task owns a conversation and successive workflow runs. Completing a workflow leaves the task open in `waiting_workflow`. Only explicit task completion sets `closedAt`, clears the draft and prevents further messages. A completed model turn does not close a task.

Each workflow snapshot has an independent `instanceId`, definition revision, configured continuation IDs, steps, result revisions, approvals and timestamps. The active snapshot is `Task.workflow`; completed predecessors are stored once in `Task.workflowHistory` in the same durable task record. Starting a continuation atomically archives the preceding snapshot, records its input reference and starts the next workflow on the same task. Only one run may execute at a time. Request IDs make retries idempotent; database savepoints compose the transition and run creation in one transaction.

Continuation choices come from the completed snapshot's `nextWorkflows`. The selected target uses its current saved definition; later definition edits do not change a running snapshot. Continuations may form cycles, such as Development → Code Review → Development. Each pass gets a distinct instance ID. There is no workflow-name-specific dispatch in the engine.

The chat shows configured continuation buttons and Complete task after workflow completion, while keeping its composer available. Discussion between workflows permits task-memory reads, questions and an explicit workflow selection proposal, with no source mutations. The existing selection interaction starts a proposed continuation only after the user selects it. Completion hides the composer while preserving the conversation.

Actions and interactions are scoped to workflow instance, step and revision. Approval receipts and keys include the instance ID. Previous permissions, Ready results, branch authorizations and plan approvals are not inherited. Source references are historical evidence; current repository state must be inspected independently.

The model receives a compact preceding-workflow overview with artifacts, branch/commit references and report references. Existing task-memory methods retrieve exact historical evidence without duplicating conversations or expanding every prior report. `read_step` accepts `workflowRunId/stepId@revision`; `read_source` reads the directly preceding workflow's evidence. Existing bounded task-memory summarization remains responsible for long conversations.

## Development verification and result approval

Development runs Implement → Verify → Review result → Commit. Verify explicitly depends on Implement; Review result depends on Verify; Commit depends on the approved Review result. The internal review step ID remains stable when its displayed title changes.

Verification records actual passed, failed and not-run checks before the user reviews the outcome. Code changes requested during verification or result review reopen Implement. The existing dependency graph then invalidates dependent verification and review results; the updated implementation must pass through Verify and another user review. A request to repeat checks without code changes may reopen Verify. These choices and dependencies belong to the workflow definition; the engine contains no Development-specific transitions.

## Code Review

The editable template has four steps:

1. Identify the actual change range, repositories, approved plan and review exclusions.
2. Verify affected architecture, module boundaries and existing project conventions using relevant context and source code.
3. Review correctness, regressions, contracts, security and verification gaps; separate actionable evidence-backed findings from preferences.
4. Save and agree a distinct Markdown review report in ChangeSets. Findings include stable IDs, severity, repository/file/line references, impact and evidence. Proposed corrections specify exact files, intended results and verification. Record the reviewed revisions, checks actually performed, limitations and an explicit no-findings result where applicable.

The final report uses the ordinary step-approval protocol and repository evidence safeguard. User feedback can revise its report or affected prerequisite steps. Report approval does not execute fixes. Development is offered as a configured continuation; a correction pass establishes its own readiness and approved implementation scope. Additional workflows, including deployment, can be added through the normal workflow editor.

## IDE templates and project ownership

`BuiltinWorkflowTemplates` is the IDE-owned template catalog. Project creation explicitly copies every template into the new project's workflow documents. These are independent editable copies, with no inheritance, locked steps or automatic updates from later IDE templates. Reads never create or restore workflow files. Initializing a project again leaves existing documents intact.

Only current storage formats are supported. The task database uses schema 8; earlier database versions and inline tool-result records are rejected without conversion. Project workspaces must declare their connected repositories explicitly. No runtime migrations, old workspace reconciliation or read-time result normalization are supported.

## Responsibilities and extension contracts

The model chooses actions, arguments, assessments and rework requests from the current step. The engine validates requests, policies, revisions and state transitions; it never chooses a repository operation to fulfill the task. Tool availability describes capability, not a mandatory process.

`StepResultValidator` checks only explicit step `resultChecks`. Missing validators fail closed. `WorkflowFeature` contributes module guidance without selecting model actions. `WorkflowStateStore` persists namespaced feature state that the engine treats as opaque. The development module owns agreed ChangeSet scope constraints and the Git module owns branch records; neither is encoded in the state machine. Artifact providers own document formats, while the engine retains artifact identity and digest for approval checks.

Acceptance assessments and evidence freshness are separate. Rework marks only evidence depending on invalidated steps stale; the model’s statuses and explanations remain unchanged until the model reassesses them. Automatic execution completion is independent of task-goal completeness: deferred or unverified goals remain recorded when an execution closes, allowing the next scheduled occurrence. Pending interactions, tool approvals, required workflow reviews and lifecycle obligations still prevent premature completion.

Each tool action has a typed execution outcome independent of transport success and progress metrics. Barrier failure and standalone-run failure use that outcome. Scheduling and loop detection derive their own observations without becoming the authority for execution dependencies. Resource lock providers allow shared reads and exclusive mutations under stable canonical keys; repository adapters retain their state rechecks and policy boundaries.

## Repository disconnection

Repository removal uses a registered lifecycle, independently of workflow steps. Modules implement RepositoryLifecycleParticipant: quiesce stops producers and awaits their completion; cleanup removes only module-owned live data. The registry and source link are disconnected only after cleanup succeeds. Failures are reported and can be retried without deleting source checkouts or task history.

A repository write lease prevents new memory publication during removal and waits for in-flight publications before cleanup. Memory index updates and snapshot removal share the same project writer boundary. Only recognized snapshot files in validated real directories are removed; unexpected content or links fail closed. Other repository entries and snapshots remain intact.

Task-local context boundaries retire old overlay updates and source evidence without erasing journal records. Maintenance observations and receipts for the removed repository are cleared; late observations cannot restore them after the lifecycle version changes. New connections receive a new connection identity, so a reconnect cannot reuse an old research execution or context snapshot. Existing unrelated registrations keep their identity.

The checkout stays on disk, including IDE-managed clones. Conversations, full tool results, ChangeSets, workflow results, approvals and execution history remain saved. Historical material is not a substitute for source and context from the current registered connection.


## Context allocation and compaction

ContextPlanner is a pure, replaceable allocation contract. It receives measured input costs and protocol-complete history boundaries. Fixed instructions, tool schemas and framing are separated from the history budget; output capacity is reserved before history watermarks are calculated. The target watermark leaves room for subsequent turns. The recent-message count is a preference, while the newest complete exchange and verbatim original/latest user requests are retained. No workflow or tool names influence allocation.

TaskContextManager reuses validated checkpoints and bounded cached token counts. Exact serialized text and counter identity determine cache entries; only digests and scalar counts are retained in the cache. A process-local ResourceLockManager lease serializes preparation per project/task/execution across manager instances. Waiters reread the current journal after acquiring the lease, and cancellation of a waiter does not abort the owner. Checkpoint compare-and-set and source-digest validation remain the durable authority against competing writers or changed history.

Before calling the summarizer, the planner selects an input-bounded prefix with useful estimated savings. A request that fits may reuse its existing context when the target headroom cannot be reached. Hard overflow may require several bounded prefix batches. Each accepted checkpoint must actually reduce the measured active context; ineffective boundaries are excluded from that preparation. Complete source history and full tool results remain in storage and accessible through task-memory references. Summaries cannot grant permissions or replace workflow state, policies or approval receipts.

Timing records context preparation reuse, compaction reason, estimated tokens before/after, savings, fixed context size, remaining capacity and coordination wait. Aggregate metrics are scoped to the task execution and remain available beyond the bounded recent-event view. Token estimates describe the engine's serialized projection, independently of provider-reported input and cached-token usage.


## Mandatory tool approval reasons

Allow/Ask/Deny are the only tool access decisions. Installed middleware may add a typed ToolCheckVerdict with bounded, machine-readable reason codes and user-facing explanations. Ask and Deny checks require a reason; Allow checks cannot carry mandatory reasons. The kernel composes decisions monotonically and records the originating middleware ID. It does not interpret tool names, command families or severity scores.

Preflight assessments, reason-bearing authorization, exact arguments, prepared state and environment revision remain bound to the action fingerprint. Presentation cannot rewrite assessment authority. The chat renders explanations supplied by the installed check; tool settings expose access rules without a second score-based control. Storage adapters accept only their current declared fields. Historical action/event payloads stay in the journal and are not rewritten when installed contracts change.

Local preflight distinguishes descriptive uncertainty from mandatory approval findings. Only concrete dangerous-operation findings with exact input evidence escalate Allow; ordinary builds, tests and local runs do not escalate merely because invoked code or output is unknown. Ask and Deny remain authoritative. Finding interpretation belongs to installed middleware, while the core only composes structured decisions and reasons.

## Provider sessions and background preparation

ModelProvider declares optional context-window/output capabilities. Unknown capabilities retain the conservative default budget. The runtime composes stable guidance before the replaceable engine-state snapshot; capability schemas and current permissions remain explicit. It supplies an opaque session identity and request purpose through ModelTurnPolicy, without selecting tools or actions for the model. The adapter owns transports and tuning supported by its selected model.

The ChatGPT adapter shares an identity-scoped model catalog lookup with a five-minute TTL and invalidates it on relevant HTTP authentication/model failures. Prompt cache keys isolate normal task requests from summary requests. Responses WebSocket sessions retain only connection-local response IDs and item hashes; store remains false. An exact unchanged history prefix permits delta input, while changed tool declarations or generation settings, owner, task or compacted history reset the continuation. Current access rules are re-evaluated by the engine for every action independently of connection reuse. Top-level instructions are always replaced by the current snapshot. Unsupported handshakes fall back to HTTP before a generation is sent and are not reprobed each turn. Post-send transport failures are surfaced without automatic replay. An explicit previous_response_not_found before output permits one full-input retry. Connections and caches are bounded and idle connections expire.

Background compaction uses an earlier watermark and a snapshot of a complete history prefix, not tool execution. Fitting foreground requests continue without waiting; a request needing compaction may await pending background work. Publishing checks the execution identity, source digest, checkpoint head and version. Appended messages remain outside the checkpoint and visible verbatim. Cancellation, changed sources, stale heads and failed validation cannot replace the checkpoint. Background telemetry is suppressed after cancellation so shutdown cannot write to closed storage. The full journal, results, approvals and workflow state are never replaced by a model summary.

Timing distinguishes foreground/background summarization, waiting, catalog lookup, connection setup, HTTP header wait, stable instructions/current state/tool-schema costs, batch call counts and full versus incremental input-item counts. Component counts are estimates; provider input/cached/output usage is separate. Background and nested stages overlap and must not be added as wall time.

## Interrupted tool exchanges

The shared action journal pairs every persisted model tool call with a durable result. When a run fails, unstarted actions receive an explicit `interrupted / not_started` result; in-flight actions receive `interrupted / unknown` because their effects may already have occurred. Completed outcomes and results remain intact. Pending approvals are revoked; historical approved/denied decisions remain recorded. No operation is automatically replayed.

Continue and new user input settle unfinished exchanges from earlier stopped runs before creating the next model attempt. This also handles a task that was already stopped before the update, without a database migration or rewriting its messages. The model then decides whether to inspect state or propose a fresh action, which passes through the current scope, policies and approvals. Crash recovery and ordinary run failure use the same journal implementation.

Lifecycle failures preserve a safe participant ID, phase and bounded operating-system error code. Raw exception messages, stack traces and credentials are not copied into model history.

## Continuing without a workflow

Completion leaves a task open. Continuation choices use the shared `TaskContinuationOption` interface: configured workflow successors or a conversation continuation. Every completed workflow offers **Continue without workflow**, including workflows with no configured successors. The same choice is available through the model's workflow recommendation and the channel-neutral conversation controls, so IDE and Telegram use the same guarded transition.

Selecting conversation archives the completed workflow snapshot, including results, evidence, artifacts and feature state, in the same task execution. A durable continuation receipt deduplicates retries. The active workflow is removed and the mode becomes ordinary conversation; no implementation, publication or tool operation is selected by the engine. A direct button selection waits for a new message. Answering a model-proposed continuation resumes that existing request. The model can retrieve archived results through task memory and must inspect current state before further operations.

Task acceptance, project context, execution approval settings and installed tool policies remain independent of the mode. Workflow step restrictions apply only while a workflow is active. Switching modes does not approve any tool action, and a prepared action bound to a previous workflow cannot reuse its permission after the switch. Active or closed workflows reject this continuation. There is no general leave-active-workflow command or migration; the manual cancellation of an unintended repeat is a separate, explicitly authorized local state correction.

## ChangeSet execution progress

The ChangeSet module separates approved plan content from execution progress using a `ChecklistProgressCodec`. The Markdown implementation discovers structural task-list items, assigns item IDs within the plan revision, and updates existing items in a single `changesets.progress` batch. The read result includes statuses and evidence. Only `done` renders as `[x]`; `implemented`, pending, blocked and deferred work stays unchecked. The model decides which status the evidence supports, reopens affected items after rework, and explains actual checks rather than claiming unperformed verification.

Every update compares both the full document digest and the approved plan digest. Progress records retain the original checkbox marks, so the artifact provider can reconstruct the exact approved content for hashing. Existing prechecked items keep their original approval identity. Changing text, scope, order or checklist membership changes the artifact revision and follows normal plan review. Notes and progress preserve each other; plan revisions retain execution notes. Full action arguments and results remain in task history.

This interpretation belongs to the artifact module, behind the existing `WorkflowArtifactSource` contract. The state machine does not parse checkboxes, infer completion, choose checks or advance steps from progress. The new method uses the existing tool policy, step selection and approved-plan access checks. Development templates grant it to branch preparation, implementation, verification, commits and publication; result review and Code Review remain read-only consumers of the original plan. New projects receive these selections through normal template copying.

## Ordering, result identity and in-step decisions

`WorkflowStep.after` controls prerequisite ordering independently from `dependsOn`, which declares result inputs. `outputs` declares produced outputs; `inputBindings` selects the outputs consumed from each dependency. The standard outputs are the complete report and provider-read artifact digests. Installed `WorkflowObserver` implementations may supply other outputs through their opaque fingerprints. Missing providers, receipts or undeclared bindings fail closed. Omitted settings conservatively consume the previous report; this is a definition default, not an old-format conversion.

Rework archives the selected result and retains downstream reports and approval receipts. Those reports are unavailable while their inputs are unresolved. Once the selected step is completed again, the engine compares the consumed output identities against the exact historical dependency receipts. Unchanged inputs preserve the downstream result and its approval. Changed inputs require fresh dependent results and their configured approvals. Revision numbers continue to identify immutable historical reports; they are not themselves a claim that source content changed. Live artifact and observer checks protect readiness, reporting and approval, with provider captures shared within each validation. The model cannot submit a fingerprint or claim that a changed output is unchanged.

In Development, the approved ChangeSet artifact binds implementation scope, while the repository evidence provider binds verification to actual source content. Findings, environment research and execution observations belong in notes and progress. Material scope, architecture, contract or acceptance changes still require revising and approving the owning plan. Source changes require new verification and result review. These bindings and process rules live in editable templates and project definitions, not workflow-name branches in the kernel.

`workflow.decide` proposes an exact current-step statement with a stable subject key and optional version-bound artifacts. It uses the shared `ToolInteraction` and conversation projection, so IDE and Telegram expose the same guarded approve/deny operation. Approval records an immutable receipt without completing the step, marking a criterion met or changing tool access. It never grants Allow, cancels Deny, enables an unselected method or substitutes for an exact tool-action approval. Repeated identical approved proposals reuse the receipt only while dependencies and artifacts match. Changed pending dependencies, artifacts, step revision or cancelled interactions cannot be approved.

Acceptance assessments and source history remain saved. During revalidation, evidence is temporarily stale. The engine may restore freshness only for unchanged dependent results whose original assessment and exact evidence dependencies remain intact; it never invents or changes a model assessment. Historical workflow snapshots are retained as recorded rather than rewritten to match later template edits.

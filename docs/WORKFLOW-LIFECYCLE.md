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

Only current storage formats are supported. The task database uses schema 7; earlier database versions and inline tool-result records are rejected without conversion. Project workspaces must declare their connected repositories explicitly. No runtime migrations, old workspace reconciliation or read-time result normalization are supported.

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

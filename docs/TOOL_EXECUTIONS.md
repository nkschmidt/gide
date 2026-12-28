# Shared tool execution lifecycle

`ToolExecutionLifecycle` is the kernel boundary for executing a tool implementation. `ToolExecutions` supplies IDs, status, bounded results, cancellation controllers and storage; `ExecutionStorage` can be implemented independently. The application connects it to the existing SQLite `ExecutionStore`. Lightweight standalone runtimes can use the in-memory implementation.

The runtime first performs workflow, path, preparation, policy and exact-approval checks. Only an authorized invocation enters the shared lifecycle. Its action records `executionId`; the implementation receives `ToolContext.executionId`, `signal` and an optional execution handle for bounded progress output. Built-in handlers, Git, Docker, file operations and installed handlers follow this same path. A rejected request is an action error, not a tool that actually ran.

Executor preparation and approval presentation are separate core records. `ToolPreparation.prepared` is the exact executor snapshot, including any original executor-provided review; `Action.review` is a detached presentation composed by middleware and the runtime. Review hooks receive detached preparation inputs and can decorate only the separate card. Environment metadata, local assessments and policy risk never rewrite the snapshot passed to policy analysis or execution. Approval fingerprints bind both records, operation semantics, authorization, workflow and environment. Persisted actions retain this separation across pauses and restarts. Adapters keep their exact target/state comparisons; no tool-specific stripping of UI fields is needed.


Local command and TypeScript adapters attach to that existing invocation. They add their process metadata and source observations to the same record rather than creating a nested execution. A manual command launched from Tools creates a record through the same lifecycle. Adapter scheduling retains its repository/resource checks; those checks are independent of execution tracking and do not claim OS isolation.

Tools now includes:

- `list_executions`: discover recent execution IDs in the current task.
- `get_execution`: retrieve status and a bounded result excerpt, plus source observations when supported.
- `cancel_execution`: request cancellation of an execution belonging to that task.

The model can inspect and cancel executions through the Tools methods. Task/project checks prevent model-side inspection or cancellation of another task's executions. Listing applies the task filter before its size limit. Full task results remain in canonical task history; execution records retain a bounded excerpt and the action/run IDs. On restart, unfinished records become interrupted and are never replayed automatically.

Cancellation is cooperative for in-process handlers: implementations must pass `context.signal` to cancellable work and check it before mutations. Process adapters also terminate the child process group. A request remains cancelling until the operation settles. Completed side effects are not rolled back; a cancelled file operation may already have reached its atomic save. Tool metadata accurately distinguishes cancelled, timed-out, failed and successful process outcomes.

Calls currently await their result in the model loop. This change unifies tracking and cancellation; it does not silently turn every tool into a background task. The shared execution interface remains available while the model is waiting. Interactive tools finish their execution when they return a question/proposal; the separate durable interaction continues to own the user's pending answer.

Installed definitions come from the current runtime through `ToolDefinitionSource`; shared storage contains only access settings for built-ins. Executions and approvals bind to the installed contract revision and effective project policy. Runtime versions do not relocate tool IDs or rewrite task snapshots.

# Docker configuration inputs

Read-only `docker compose … config` uses the existing **Docker → Read** method and its Allow/Ask/Deny policy. Command syntax is parsed with the shared argument parser, including `-f file`, `-ffile`, `--file=file`, combined short flags and flags before or after `config`. Flag values cannot masquerade as subcommands. Output files, image-digest resolution/locking, unknown options and other Compose operations do not inherit read permission.

`DockerCommandInputs` separates command input preparation from classification, policies and execution. The default repository adapter pins the Compose file list, project directory and environment-file inputs inside the current task worktree. It checks local include/extends graphs, default and explicit environment files, service/job env files, labels, credential files and config/secret files. Inputs must use literal repository paths; remote, stdin, variable-expanded input paths, external/linked/special files and unsupported YAML tags fail before execution. Bind-mount/container paths remain configuration data: `config` does not mount or read them. Graphs are bounded to 128 inputs, 12 include levels, 1 MiB per file and 4 MiB read volume. Parent-directory discovery and environment-based Compose input routing are disabled; normal defaults are supplied as explicit validated arguments. Other project environment values remain available, with no second environment merge after validation.

Prepared commands bind file digests, absent optional inputs, directory identities, effective environment identity, executable and Docker connection. Execution repeats preparation and rejects changed inputs even after approval. Hashes and input paths can appear in review metadata; source contents and environment values are not copied there. Other Docker methods keep their existing host-path guards and command policies. The kernel neither chooses Compose commands nor contains Compose-specific rules. As with other native tools, repository checks are application guards, not an operating-system sandbox against another process rewriting files during execution.

# File occurrences and range replacement

`Files.edit` accepts `{repository, path, expectedDigest}` and exactly one of `content` or `patch`. `content` is the complete new UTF-8 text, or `null` to delete. `patch` is a single-file unified diff with exact hunk coordinates and counts; matching `---` / `+++` headers are optional for an existing file. Creation/deletion require explicit headers using `/dev/null`. The file path is always selected by the declared `path`; headers cannot select another target. Git `diff --git` and `index` headers are accepted for that target, but binary patches, renames, mode changes, fuzzy matching and multi-file patches are rejected. Use full content for empty-file creation/deletion, which has no text hunk.

For example, an edit can provide `patch: "@@ -1 +1 @@\n-old text\n+new text\n"` and the SHA-256 of the current file. Hunk text is checked locally; the model need not resend the rest of the file. UTF-8 BOM and untouched line endings are preserved, additions use local line endings, and final-newline changes require standard `\ No newline at end of file` markers. Patch and resulting file are bounded to 128 KiB. All hunks are resolved before saving; a malformed later hunk writes nothing.

`FilePatchApplier` is a pure transformation interface supplied to the Files module. Both input forms use the same source inspection, policy category, approval fingerprint, task workspace, approved path scope, repository lock, content revalidation and atomic save. The transformation runs again against the current source before execution, and its result must match the prepared result digest. No patch-specific decision or Git command is added to the kernel. Full patch arguments remain in canonical action history; ordinary chat snapshots retain only compact edit metadata.

`Files.find` accepts `{repository, path, query, offset}`. It searches one regular UTF-8 repository file (up to 128 KiB), returning its SHA-256 digest, the literal query once, and up to 100 matches with line, `startByte` and exclusive `endByte`. Pagination uses the match offset. Offsets count original UTF-8 bytes, including any BOM and CRLF bytes. Matching is literal, case-sensitive and non-overlapping.

`Files.replace_range` accepts `{repository, path, expectedDigest, edits}`. Each edit has `{startByte, endByte, expectedText, newText}`. Up to 20 sorted, disjoint edits refer to the original file. The digest must still match; boundaries cannot split a UTF-8 character, and the original bytes must equal `expectedText`. Invalid or stale batches write nothing.

The replacement reuses the existing file-edit pipeline: registered repository and real path, approved ChangeSet scope, active ready write step, per-file content revalidation and atomic save. It preserves untouched bytes and line endings. Only the small query/ranges/replacement text travel through model context; the local implementation still performs an atomic file rewrite on disk.


# Scheduling and timing

`ToolScheduler` is the runtime scheduling interface. `BoundedToolScheduler` runs at most four explicitly independent readers at once. An installed `ToolExecutor` opts in with `concurrency: 'parallel-read'`; handler bindings preserve that capability. The kernel also verifies the prepared operation has only `read` effects. Tools with unknown effects, middleware, interactions or workflow transitions are not shared readers. Everything else is a sequential barrier, including arbitrary command and TypeScript handlers. A tool name or model argument cannot grant parallel execution.

Each shared group first clears preparation, repository/workflow boundaries, environment snapshots and the policy/approval checks for every member. A pending approval pauses the group before any member executes. Deny produces a result for only that call. Approving one call never approves its siblings. Authorization and implementation revisions are checked again immediately before execution. Started calls share the run cancellation signal and the scheduler waits for all started calls to settle before proceeding. Results are persisted in original call order, including across an approval pause. Every invocation keeps its separate shared execution record and cancellation handle.

Providers receive `ModelTurnPolicy.maxToolCalls`; normal turns permit up to eight calls and summarization requests one. ChatGPT enables parallel tool calls; Claude's structured response schema uses the same limit. The kernel owns scheduling regardless of provider. Dependent operations must wait for preceding results, and workflow transitions/questions remain single-call turns.

`ExecutionTiming` is available on `ToolContext`. `TaskTiming` records monotonic durations as `performance.span` events in the task database, without prompts, arguments, credentials, output or error text. Stages separate model responses, instructions, context preparation/summarization, tool preparation, policy, execution, middleware and after-action checks. Approval wait uses persisted timestamps so it survives restarts. Snapshot aggregates include the whole task, not just the latest event page. The chat header's **Timing** disclosure shows calls, total duration and longest duration for each stage. Nested spans overlap, as do concurrent calls: these totals must not be added together to infer elapsed time. Existing history is not assigned invented measurements.

# Batched repository search

`Files.search` has one array-only input. A single search is a one-element batch; there is no separate single-search or batch-search method:

```json
{
  "queries": [
    {"id":"entry-points","repository":"backend","path":"src","mode":"content","query":"createServer","offset":0},
    {"id":"routes","repository":"backend","path":"src","mode":"paths","query":"route","offset":0}
  ]
}
```

A batch contains 1–8 unique query IDs. Each target is validated before execution; execution rechecks its prepared repository binding. Related queries reuse the file inventory within that batch only. At most two queries execute simultaneously within a batch. Results use `{results:[{id,...}]}` in input order. Each query retains independent match/file pagination and bounded excerpts. The combined output is bounded; an output-limited query returns its next match offset without skipping the rest of the current file page. Runtime errors are isolated by query, while invalid target bindings fail preparation. Git metadata, excluded/generated files, unsafe links, unregistered repositories and filesystem escapes remain blocked.

When task context needs a compact transport view, the budget is shared across batch members so later query IDs and errors stay visible. Truncated members are explicitly marked, and the canonical full result remains retrievable by its result reference.


# Progress and loop protection

Every model run uses `RunProgressPolicy`; the application installs `ProgressRunPolicy` for ordinary chat, workflows and analysis alike. There are no total turn ceilings such as 12 or 80. The default pause thresholds are eight model turns without new progress, or eight failures/denials of the same operation without a verified state change. Independent calls in one response belong to one model turn, so batching does not consume extra stalled turns.

An installed `ToolExecutor.progress` reporter projects `{request, value?}` from its validated arguments, prepared binding and result. Return `undefined` for results that contain no useful observation. The runtime persists only canonical SHA-256 signatures on the action, never a duplicate result or credentials. Handler and method bindings preserve this capability. File reads report successful files only; search excludes query IDs and normalizes independent query order; Context ignores volatile update times. Git reads report stable source observations. Unknown handlers conservatively earn progress for a new successful request, not for fresh execution IDs or clocks in their output. Failed native execution metadata cannot grant progress even if its adapter returns a JSON result.

Workflow checkpoints use engine-owned step/phase, criterion statuses and recorded branch bases and verified source observations, not generated summaries, references, timestamps or revision counters. Lifecycle participants may supply stable observed state through `TaskLifecycleParticipant.progress`; repository context maintenance contributes observed source versions and reconciliation state. This lets repeated commands continue when actual source state changes, while an A/B cycle of previously seen states does not keep a run alive. Verified state changes reset repeated-failure detection; merely reading a new diagnostic result does not.

This policy detects observable repetition, not semantic task completion. Workflow criteria, approvals, repository guards, cancellation and execution resource bounds still govern actual work. A stalled run becomes `interrupted`, records `run.progress_stalled`, and preserves history/results. Continue starts a new attempt using saved history; finished executions are not replayed automatically. Progress signatures are rebuilt from persisted action evidence, so UI reconnects do not reset a running attempt's detector.

## Continuation and historical evidence

Explicit Continue requests persist a run trigger. The kernel supplies a bounded attempt context separating unresolved failures from earlier attempts and observations from the current attempt, scoped to the same task execution. A successful retry supersedes the old error in this projection without changing the action journal. Continue requests reassessment under current capability definitions and policies; it grants no access, approval or permission to replay completed effects. Installed function names are mapped to stable tool IDs in the current capability context, so step requests use actual `id#method` references.

Workflow observers can supply domain context through `WorkflowObserver.context`. The Git observer projects immutable comparison anchors as `baseCommit`, `baseBranch` and `workBranch`, never as a recorded current HEAD or commit receipt. Live repository state is read through tools. Follow-up workflow context uses the same observer projection. No Git-specific retry rule is embedded in the generic attempt context.

Pull request delivery uses the `PullRequestClient` port supplied by a forge adapter. Publication of an exact approved commit and confirmation of a PR are separate outcomes: `url` with `linkKind: pull-request` identifies a confirmed PR; an unconfirmed PR returns `status: published`, a separate `formUrl` and typed diagnostics with stage and safe failure metadata. Raw CLI authentication output is not exposed. Existing PRs retain their URLs when the API head lags the push, with `headVerified: false`; one bounded read can confirm convergence. Uncertain creation is reconciled by reading, never by repeating creation. These adapter decisions do not alter workflow routing, permissions or exact-operation approvals.

Capability discovery exposes exact installed method references independently of current step selection. Callable schemas still contain only enabled current-step methods. Invalid composed references are rejected with canonical discovery hints; they never become aliases or grant access. Access requests use the same policy and explicit review interfaces as before.

Human interaction placement is a shared conversation projection. `ConversationDocument.work` contains the authoritative pending interaction entries and a compact current queue, independently of transcript pagination. The IDE renders these decisions beside the composer and defers queued cards until execution starts. Telegram owns one editable work message per task topic, current-selection navigation, full folded details and a Pending actions shortcut that retires the previous keyboard before moving controls to the bottom. Loading history never republishes live approval buttons. Every response still uses the original interaction ID, execution ID and guard through `ConversationService.dispatch`; display and navigation never grant permission or execute an operation. Current pending and queue identifiers override retained stale page metadata without rewriting the journal.

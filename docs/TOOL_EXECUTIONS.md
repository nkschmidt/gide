# Shared tool execution lifecycle

`ToolExecutionLifecycle` is the kernel boundary for executing a tool implementation. `ToolExecutions` supplies IDs, status, bounded results, cancellation controllers and storage; `ExecutionStorage` can be implemented independently. The application connects it to the existing SQLite `ExecutionStore`. Lightweight standalone runtimes can use the in-memory implementation.

The runtime first performs workflow, path, preparation, policy and exact-approval checks. Only an authorized invocation enters the shared lifecycle. Its action records `executionId`; the implementation receives `ToolContext.executionId`, `signal` and an optional execution handle for bounded progress output. Built-in handlers, Git, Docker, file operations and installed handlers follow this same path. A rejected request is an action error, not a tool that actually ran.

Local command and TypeScript adapters attach to that existing invocation. They add their process metadata and source observations to the same record rather than creating a nested execution. A manual command launched from Tools creates a record through the same lifecycle. Adapter scheduling retains its repository/resource checks; those checks are independent of execution tracking and do not claim OS isolation.

Tools now includes:

- `list_executions`: discover recent execution IDs in the current task.
- `get_execution`: retrieve status and a bounded result excerpt, plus source observations when supported.
- `cancel_execution`: request cancellation of an execution belonging to that task.

The Tools page shows the project execution history and can stop a running handler or process. Task/project checks prevent model-side inspection or cancellation of another task's executions. Listing applies the task filter before its size limit. Full task results remain in canonical task history; execution records retain a bounded excerpt and the action/run IDs. On restart, unfinished records become interrupted and are never replayed automatically.

Cancellation is cooperative for in-process handlers: implementations must pass `context.signal` to cancellable work and check it before mutations. Process adapters also terminate the child process group. A request remains cancelling until the operation settles. Completed side effects are not rolled back; a cancelled file operation may already have reached its atomic save. Tool metadata accurately distinguishes cancelled, timed-out, failed and successful process outcomes.

Calls currently await their result in the model loop. This change unifies tracking and cancellation; it does not silently turn every tool into a background task. Users can inspect and cancel the current call from Tools while the model is waiting. Interactive tools finish their execution when they return a question/proposal; the separate durable interaction continues to own the user's pending answer.

Installed method relocation matches stable handler bindings, transfers policies and rewrites stored workflow selections and task snapshots. The retired manifest/catalog entry is removed only after those updates complete. There are no callable aliases for the old Executions family.

# File occurrences and range replacement

`Files.find` accepts `{repository, path, query, offset}`. It searches one regular UTF-8 repository file (up to 128 KiB), returning its SHA-256 digest, the literal query once, and up to 100 matches with line, `startByte` and exclusive `endByte`. Pagination uses the match offset. Offsets count original UTF-8 bytes, including any BOM and CRLF bytes. Matching is literal, case-sensitive and non-overlapping.

`Files.replace_range` accepts `{repository, path, expectedDigest, edits}`. Each edit has `{startByte, endByte, expectedText, newText}`. Up to 20 sorted, disjoint edits refer to the original file. The digest must still match; boundaries cannot split a UTF-8 character, and the original bytes must equal `expectedText`. Invalid or stale batches write nothing.

The replacement reuses the existing file-edit pipeline: registered repository and real path, approved ChangeSet scope, active ready write step, task feature branch, owned working-tree changes and atomic save. It preserves untouched bytes and line endings. Only the small query/ranges/replacement text travel through model context; the local implementation still performs an atomic file rewrite on disk.

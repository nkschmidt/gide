# Repository analysis

A background analysis completes only when its `context.publish` action succeeds. It inventories repository areas, reads their sources and publishes focused architecture topics; a prose model response is not a saved result.

The runtime receives a provider-neutral `RunProgressPolicy`. Chat, workflows and repository analysis all use the same `ProgressRunPolicy`, with no fixed model-turn ceiling. New successful requests, declared semantic observations and verified engine/source state changes advance work. Repeated requests, previously seen observations and errors do not. Eight stalled turns pause the run; repeated failures of the same request also pause it unless verified state changes justify another attempt. The policy is independent of task kind. User cancellation and provider failures remain separate conditions.

Model-issued actions record their turn number so progress can be reconstructed from durable execution history. Explicit retries reuse a failed or interrupted analysis only when repository registration and provider match. Completed actions and evidence remain available; they are not replayed. A changed provider or registration starts a new analysis.

Publication accepts repository-relative evidence such as `go.mod` and canonical paths such as `repositories/back/go.mod`. Both resolve to canonical stored references and must match successful file reads in this analysis. Absolute paths, traversal, another repository and unread files cannot establish evidence. Generation, evidence and source freshness checks still apply.

Project setup requires a saved provider selection in Settings before analysis starts. It does not infer a provider from an unsupported old settings format.

## Comprehensive research and bounded retrieval

Research first inventories discovered services, functional modules, capabilities and cross-cutting concerns with `context.plan`, in batches of at most 32 areas. Each area declares actual source roots. The model traces entry points, routes, events, jobs, layers, data ownership and extension patterns, then uses `context.stage` to journal up to eight focused cards per call. Stable hierarchical IDs, such as `services/market` and `capabilities/backtesting`, replace the former seven fixed topic slots. There is no 24-file sampling target.

Drafts are reconstructed from successful task actions already in SQLite, across runs and memory compaction. There is no duplicate transcript, separate draft database or intermediate project-memory snapshot. `context.progress` pages through inventory coverage; `context.get` with `source: "draft"` retrieves selected staged cards only inside their own research task. Ordinary tasks cannot access another task's drafts.

`context.publish` now finalizes the journal-backed proposal using only repository, summary, expectedGeneration and retirements. It cannot accept an inline shortcut around inventory coverage. Functional areas require source evidence. Partly verified areas retain explicit unknowns, and external cross-cutting concerns may be explicitly unverified; unread functional areas remain pending. Unverified areas remain visibly distinct from covered areas; this validates the declared inventory, not a proof that every possible business behavior was discovered. Only final publication updates architectural memory. Starting analysis or Refresh analysis authorizes saving the final verified map. Both publish automatically without a separate content review. Generation, coverage and source checks still apply; failed or incomplete research leaves saved memory unchanged. Explicit Ask/Deny tool policies remain independent access controls.

Storage accommodates 256 focused cards and 1,024 cited files, with a 4 MiB safety bound per generation; each card remains limited to 4,500 characters. These are storage safeguards, not a small sampling target. Staging prevents a large map from becoming one oversized model tool call. Automatic prompts contain a compact repository/category index and only a few routing hints. `context.index` searches and pages topic links, and `context.get` loads only one or two chosen bodies. The IDE uses the full local metadata catalog for topic search and shows coverage and explicit gaps.

### Using saved context during workflow work

Development and Code Review templates select `builtin.context#index` and `builtin.context#get` in every step. These are ordinary editable method selections, not implicit engine privileges: custom workflows, project policies and the task's frozen workflow snapshot remain authoritative. The separate memory-update step has been removed. The kernel supplies context maintenance methods when source changes require them; research draft methods remain restricted to analysis.

The shared model instructions require task-relevant repository work to search the topic index, load matching cards, and check their observations against current source. Search supports task terms and module/service responsibilities, pagination and broader queries when necessary. Already loaded cards can be reused; after compaction the model retrieves the needed details again. Missing or denied context is reported and current source is researched without inventing saved knowledge. Administrative steps need not retrieve architecture unless their work actually depends on it.

The Development research step and Code Review architecture step also assess topic retrieval in their completion criteria. These are agent assessments, not proof that the model cannot overlook a topic. The engine continues to enforce method access and policies; it does not guess architectural relevance from step names or automatically grant context methods to custom steps.


## Single generated snapshot

Each repository retains one active JSON generation and the small shared index that locates it. The JSON is the source used by `context.index` / `context.get`; no duplicate Markdown is generated. Project Context renders the JSON as topic cards. Generated `context/memory` storage is read-only through the IDE file provider, including aliases; model tools update it through the validated atomic publication/update mechanism. Ordinary repository source files remain editable. This is an IDE editing boundary, not a restriction on the user's own operating-system access.

## Kernel lifecycle and task-scoped context

Architecture maintenance is a kernel lifecycle obligation, independent of workflow IDs or steps. `TaskLifecycleParticipant` is the extension interface; the runtime observes source before work and after potentially mutating actions, injects participant instructions and required capability references, and checks obligations before workflow completion and task closure. The workflow engine calls the same completion guard, including the final human-review path. Removing a workflow step or its tool selections cannot bypass this obligation; project tool policies remain authoritative.

The context participant records source-content fingerprints, evidence references and explicit updated/unchanged receipts in the existing task database. An unchanged decision requires a concrete reason and current successfully read source evidence. A subsequent source change invalidates the receipt. The source observer is an adapter, not workflow-state-machine Git logic: its Git implementation fingerprints actual registered-repository source, ignores commit-only changes, and identifies the remote default branch or an unambiguous local main/master. Source verification inherits the existing bounded repository verification limits.

`context.update` in the IDE stages architecture deltas in successful task actions instead of immediately replacing project memory. Effective `context.index` / `context.get` include this task's deltas; other tasks see only shared memory. Original messages and deltas are not copied into another transcript or project folder. Use `source: "published"` for the shared map explicitly. Staged topic evidence remains versioned and stale source references require revalidation before reconciliation. Earlier unrelated task deltas are preserved across further edits.

`context.reconcile` completes the obligation with evidence-backed updated or unchanged semantics. Unmerged feature-branch knowledge remains task-local. Only exact source verified on an identified base branch can promote an updated task snapshot into shared JSON memory, using generation and file-hash checks and atomic publication. Returning to the base branch with the exact merged source reopens a task-local receipt for promotion. There is no background polling of external PR merges: promotion is checked when this task is reconciled on the base, or shared memory can be regenerated by explicit analysis. Cancelled or abandoned tasks do not publish their deltas into shared context. Deployment choice is not source-version evidence.

## Resynchronization order

Refresh first reads saved topic cards and their current sources. `context.stage` requires each existing topic to be explicitly restaged or retired with an ID and reason before new topic cards may be added. Finalization rejects an unaudited old topic. The new map atomically replaces the old snapshot only after coverage, evidence, current generation and source hashes pass. Obsolete topics are not silently carried forward; unfinished audits do not overwrite saved memory. The model still assesses the truth and architectural significance of facts: these checks are provenance and lifecycle enforcement, not an automatic semantic proof.

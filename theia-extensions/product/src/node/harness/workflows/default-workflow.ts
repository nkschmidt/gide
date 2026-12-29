import { WorkflowAuthorizationGuidance, WorkflowAuthorizationReminder, AuthorizationReady, AuthorizationDone, AuthorizationPlanDone, AuthorizationBlockerDone } from './authorization-guidance';
import { ChecklistAssessmentGuidance, ChecklistAssessmentDone } from './checklist-guidance';
import { WorkflowToolExecutionGuidance } from './execution-guidance';
import { initialStepTools } from '../../../common/workflow-tool-defaults';
import { WorkflowDefinition } from '../../../common/workflow-service';

export const DevelopmentWorkflow: WorkflowDefinition = {
    "id": "development",
    "version": "1.5.0",
    "name": "Development",
    "description": "Agree on the task, verify the repository base, study existing architecture, approve a ChangeSet, implement and verify focused changes, then review the verified result before committing.",
    nextWorkflows: ["development", "code-review"],
    "steps": [
        {
            "id": "understand",
            "after": [],
            "dependsOn": [],
            "outputs": ["report"],
            "inputBindings": {},
            "tools": initialStepTools("development", "understand"),
            "title": "Understand the task",
            "instructions": "Read the request from the task chat. Describe the problem, desired behavior, scope, exclusions, constraints and observable acceptance criteria. Resolve questions using the conversation and available project information; ask the user about unresolved product decisions instead of guessing. If uncertainty blocks a correct solution, wait for clarification. Present the resulting task brief in chat and obtain explicit user confirmation before studying the implementation. Preserve temporal qualifiers such as \"first\", \"for now\" and \"until\". Separate permanent exclusions from temporary holds; record each hold's condition and when to revisit it. An unresolved future choice stays pending. Never turn a temporary limit into a permanent prohibition or infer one from silence." + "\n\n" + WorkflowAuthorizationGuidance,
            "definitionOfReady": [
                AuthorizationReady,
                "The user request and relevant conversation are available."
            ],
            "definitionOfDone": [
                AuthorizationDone,
                "The problem, desired behavior, scope and exclusions are recorded in a concise task brief.",
                "Constraints and observable acceptance criteria are documented; temporary holds retain their conditions and revisit points.",
                "Blocking ambiguities are resolved; remaining assumptions are explicitly stated.",
                "The task brief is presented in chat for user approval."
            ],
            "approval": true,
            "enabled": true
        },
        {
            "id": "verify-base",
            "after": ["understand"],
            "dependsOn": ["understand"],
            "outputs": ["report"],
            "inputBindings": {},
            "title": "Verify repository base",
            "tools": initialStepTools("development", "verify-base"),
            "instructions": "Before Study, identify relevant repositories and the agreed base/remote from the approved brief, repository metadata and this task history. Use the actual default branch (main/master or agreed alternative). A detached task view is expected, not evidence of freshness. A linked task is new unless this task already has a recorded work branch/base; parent history does not establish its baseline. For a NEW task, inspect clean state and conflicts, fetch only the agreed remote/ref through git.command under current policies, and confirm the resulting remote-tracking commit with successful evidence. Only when the task view is clean, align its detached HEAD to that verified commit through git.command; preserve the shared checkout and unrelated refs. Do not create the feature branch until ChangeSet approval. Report remote, base ref/commit, worktree HEAD and freshness evidence before researching implementation. For a CONTINUATION/rework with a recorded base or task changes, preserve the immutable comparison base, branch, commits, index and working files. Revalidate actual task state and review its diff against that base; remote movement never authorizes checkout, reset, rebase or replacement of the task anchor. Record upstream divergence and ask only when integration or a changed base requires a user decision. Never force, clean, stash or discard work. On dirty/conflicting state, unavailable access or unverifiable freshness, explain the evidence and use ask_user for a resolvable choice or report blocked. Do not call a local ref or ls-remote alone a prepared fresh worktree. Honor Deny; no alternate-tool bypass. Keep evidence concise and reuse valid observations within this attempt.",
            "definitionOfReady": [
                "The task brief is explicitly approved.",
                "The relevant repository connections and agreed or discoverable base branches are identified."
            ],
            "definitionOfDone": [
                "For new tasks, the agreed remote base commit is confirmed by current successful fetch evidence and the clean task view is aligned to it before Study.",
                "For continuations, the recorded comparison base, task branch, commits and working changes are preserved; upstream differences and any integration decision are explicit.",
                "Remote, base ref/commit, task HEAD, cleanliness/conflicts and supporting action references are recorded; no unresolved setup blocker is hidden."
            ],
            "approval": false,
            "enabled": true
        },
        {
            "id": "study",
            "after": ["verify-base"],
            "dependsOn": ["understand", "verify-base"],
            "outputs": ["report"],
            "inputBindings": {},
            "tools": initialStepTools("development", "study"),
            "title": "Study the project",

            "instructions": "Use the approved brief to identify affected repositories, components and dependencies. Search context.index by task terms and architecture responsibilities; load relevant context.get cards, reuse valid task evidence and verify it against current source. Record missing or stale context. For affected boundaries, record layers, contract ownership, allowed dependency directions, implementation ownership and composition points, citing representative source examples. Inspect imports, public parameter/return types and construction patterns; distinguish intended conventions from existing violations. Do not infer rules from directory names alone or copy a violation as precedent. Resolve conflicting rules or undocumented exceptions through focused research or ask_user. Record the impact map, relevant data/integration contracts, tests, risks and unknowns. Use the task source view established by verify-base. Before implementation research, confirm its recorded freshness evidence (new task) or preserved comparison base and task branch (continuation). If that evidence is missing or invalid, return to verify-base. Never replace a continuation baseline with current upstream merely to make it fresh. Use Shell for bounded, non-mutating environment discovery: installed tools and runtime versions. Prefer Files for source search and reads. Do not install software, launch applications, change files or contact services for environment discovery. Keep tool policies and required approvals. Do not edit implementation during study. On rework reuse valid findings and inspect only changed or missing evidence; do not repeat the full study when the approved approach remains supported." + "\n\n" + WorkflowToolExecutionGuidance,
            "definitionOfReady": [
                "The user has approved the task brief.",
                "verify-base has confirmed a fresh source view for a new task, or preserved and revalidated this task baseline for a continuation.",
                "Connected repositories and relevant project context are accessible."
            ],
            "definitionOfDone": [
                AuthorizationDone,
                "Required repositories, affected modules and relevant dependencies are identified.",
                "Affected layers, contract ownership, allowed dependencies and composition patterns are documented with source references; conflicts and exceptions are explicit.",
                "Relevant saved topics have been searched and loaded, or missing, unavailable or stale context is explicitly recorded.",
                "Relevant tests, integration contracts, data changes and compatibility risks are identified.",
                "Current Git branches, expected base branches and working-tree state are recorded; unexpected state is resolved with the user.",
                "There is enough verified context to prepare a concrete ChangeSet, with no blocking technical questions."
            ],
            "approval": false,
            "enabled": true
        },
        {
            "id": "changeset",
            "after": ["study"],
            "dependsOn": ["understand", "study"],
            "outputs": ["report", "artifacts"],
            "inputBindings": {},
            "resultChecks": ["changeset-plan"],
            "tools": initialStepTools("development", "changeset"),
            "title": "Prepare the ChangeSet",
            "instructions": "Create one task-specific Markdown ChangeSet; on rework revise the same file. Describe the problem, intended behavior, scoped changes per repository/module/file or symbol, exclusions, dependencies, data/API impacts, base/feature branches, risks, acceptance and verification. Cite studied patterns and source examples; resolve blocking uncertainty instead of inventing paths. For changed boundaries record layer, contract owner, allowed dependencies, implementation and composition, with a boundary verification item. Use separate checklist items for independently verifiable outcomes. Keep temporary holds and pending publication decisions distinct from permanent exclusions. Revisit holds at their stated checkpoint. Reopen this step only for material scope, approach, architecture, contract or acceptance changes; in-scope fixes return to implement regardless of code size. After reconciling authorizations and checking execution feasibility, show a concise summary and saved-file link, then request approval of this revision." + "\n\n" + WorkflowAuthorizationGuidance,
            "definitionOfReady": [
                AuthorizationReady,
                "The task brief is approved and project research is complete.",
                "Affected repositories, modules, existing patterns and relevant Git state are known.",
                "Blocking product and technical questions have been resolved."
            ],
            "definitionOfDone": [
                AuthorizationPlanDone,
                AuthorizationDone,
                "A unique Markdown ChangeSet is saved in changesets/ and linked in chat.",
                "The ChangeSet specifies why, where and how changes will be made and what observable result is expected.",
                "Per-repository changes, architecture references, risks and verification criteria are documented.",
                "Changed dependency boundaries identify contract owners, implementation placement, wiring and planned architecture checks.",
                "User constraints retain their source and duration; pending publication choices are distinct from permanent exclusions.",
                "The proposed ChangeSet revision is presented to the user for approval."
            ],
            "approval": true,
            "enabled": true
        },
        {
            "id": "prepare-git",
            "after": ["changeset"],
            "dependsOn": ["changeset", "verify-base"],
            "outputs": ["report"],
            "inputBindings": {"changeset": ["artifacts"]},
            "tools": initialStepTools("development", "prepare-git"),
            "title": "Prepare feature branches",
            "instructions": "After ChangeSet approval, recheck Git state and verify-base evidence for each repository to change. For CONTINUATION/rework, call git.prepare_branch to revalidate the recorded task branch with current git.status receipts. Preserve its immutable base, commits, index and working changes; never substitute current upstream for the task anchor. Review actual diff against the recorded base and agreed scope. For a NEW task, reconfirm the agreed remote base from verify-base. If it advanced, reassess affected findings and plan before branch creation. Use only a clean task view: staged/unstaged changes, untracked files and unresolved merge/rebase operations must be absent. Keep the shared checkout and unrelated refs unchanged. Create a unique feature branch only after plan approval; never reuse or overwrite another branch. When the task view is detached at a verified remote commit, pass refs/remotes/<remote>/<base> as baseRef to git.prepare_branch; keep baseBranch as the agreed PR target name. The tool checks the selected ref and current snapshot, not remote freshness. If state is dirty, unexpected or unverifiable, explain it and ask for a specific course of action; never reset, force, clean, stash or discard work. Record actual base ref/commit and feature branch in ChangeSet execution notes; do not rewrite the approved plan. Report partial setup and stop before implementation on blockers. Batch-update relevant checklist items with changesets.progress and evidence; keep blocked/deferred items unchecked." + "\n\n" + WorkflowToolExecutionGuidance,
            "definitionOfReady": [
                "The user has approved the current saved ChangeSet revision.",
                "The repositories to modify and planned branch names are identified."
            ],
            "definitionOfDone": [
                "Each repository has no unresolved Git operation and is either clean for initial creation or has changes reviewed against the agreed task for revalidation.",
                "The agreed main/master or alternative base branch and base commit are verified.",
                "A new feature branch is prepared, or the recorded task branch is revalidated without resetting or discarding work.",
                "Actual repository, base commit and feature branch details are recorded in the ChangeSet; there are no setup blockers."
            ],
            "approval": false,
            "enabled": true
        },
        {
            "id": "implement",
            "after": ["prepare-git"],
            "dependsOn": ["changeset", "prepare-git"],
            "outputs": ["report", "repository-source"],
            "inputBindings": {"changeset": ["artifacts"]},
            "tools": initialStepTools("development", "implement"),
            "title": "Implement the ChangeSet",
            "instructions": "Implement only the approved ChangeSet on the prepared feature branches. Use the studied project context, architecture boundaries, existing patterns and implementation examples. Make focused changes sufficient for the acceptance criteria; avoid unrelated refactoring, speculative abstractions, new dependencies or extra functionality. Add or adjust relevant tests with the code. Preserve other work; if unexpected edits appear, stop and clarify ownership. If a material scope, architecture or contract change is needed, update the ChangeSet and request user approval before proceeding. Use changesets.progress with current item IDs and both digests to batch-update the checklist. Record actual evidence; implemented is not verified done. Reopen affected items on rework. Keep execution notes accurate. Do not claim edits that were not performed or automatically commit, push or merge. For in-scope rework, keep the approved ChangeSet and prepared task branches; update notes and progress without rewriting the approved plan. Then repeat verify and review-implementation. Check changed imports, fields, constructors and public parameter/return types against the studied boundary rules. Inject implementations at the verified composition point. Check whether interfaces leak concrete types across a boundary the project intends to keep abstract. Do not copy existing violations as precedent." + "\n\n" + WorkflowToolExecutionGuidance + "\n\n" + WorkflowAuthorizationReminder,
            "definitionOfReady": [
                AuthorizationReady,
                "The current ChangeSet revision is explicitly approved.",
                "Feature-branch preparation is complete for every repository to modify.",
                "The required project context, source references and relevant permissions are available."
            ],
            "definitionOfDone": [
                AuthorizationDone,
                "Changed dependency boundaries, imports and public types follow the studied rules; deviations are resolved or explicitly reported.",
                "The approved ChangeSet changes and relevant tests are implemented in the intended repositories.",
                "The implementation follows the studied architecture and patterns without unrelated changes.",
                "The ChangeSet checklist records actual changes and any approved deviations.",
                "Changed files and repository branches are identified; the work is ready for verification."
            ],
            "approval": false,
            "enabled": true
        },
        {
            "id": "verify",
            "after": ["implement"],
            "dependsOn": ["changeset", "implement"],
            "outputs": ["report"],
            "inputBindings": {"changeset": ["artifacts"], "implement": ["repository-source"]},

            "reworkTargets": ["understand", "verify-base", "study", "changeset", "prepare-git", "implement", "verify"],
            "tools": initialStepTools("development", "verify"),
            "title": "Verify the result",
            "instructions": "Verify approved acceptance criteria and final diff for missing/unrelated changes and architecture rules. Run available tests, type/lint/build and affected scenarios; check original/corrected behavior for fixes when feasible. Record actual results and evidence; separate baseline/new failures. Independently inspect changed imports, fields, constructors, public types and wiring: contract -> adapter -> composition against studied rules. Record architecture violations and unverified boundaries. Model chooses workflow.revise by plan validity, not code size: implement for in-scope fixes, then repeat verify and review-implementation; changeset only for material scope/approach/architecture/contract/acceptance changes; study for essential missing evidence; understand for changed goals. Reuse valid plan and branches. Checks without edits stay here. Reopen affected checklist items after rework. Save findings in ChangeSet notes. For new execution conditions use workflow.decide here; keep the approved plan unless scope, architecture, contracts or acceptance change. Do not commit, publish, deploy or merge here." + "\n\n" + ChecklistAssessmentGuidance + "\n\n" + WorkflowToolExecutionGuidance,
            "definitionOfReady": [
                AuthorizationReady,
                "The implementation result and relevant tests are available; user confirmation of the result follows verification.",
                "Acceptance criteria and the required verification environment are known."
            ],
            "definitionOfDone": [
                AuthorizationBlockerDone,
                ChecklistAssessmentDone,
                "A distinct source-backed architecture check covers changed dependency boundaries; unverified boundaries are not reported as conforming.",
                "Every acceptance criterion has a recorded result and evidence, or an explicit unresolved blocker.",
                "Relevant tests, static checks, builds and affected interaction scenarios have actual recorded results.",
                "The final diff is reviewed for scope, architecture consistency and unrelated changes; checks reflect the current implementation after any rework.",
                "Known failures, unperformed checks and residual risks are clearly reported; unresolved acceptance blockers prevent a success claim.",
                "The ChangeSet includes verification results and the user receives a concise report in chat."
            ],
            "approval": false,
            "enabled": true
        },
        {
            "id": "review-implementation",
            "after": ["verify"],
            "dependsOn": ["changeset", "implement", "verify"],
            "outputs": ["report"],
            "inputBindings": {"changeset": ["artifacts"], "implement": ["repository-source"]},
            "title": "Review result",
            "tools": initialStepTools("development", "review-implementation"),

            "reworkTargets": ["understand", "verify-base", "study", "changeset", "implement", "verify"],
            "reviewEvidence": ["repository-source"],
            "instructions": "Compare verified implementation, approved ChangeSet, current diff and item assessments. Present concise Markdown summary, actual checks, risks/limitations and ChangeSet link. Engine adds changed files and pins source evidence. Do not edit source or run checks; progress metadata may be reconciled before reporting. Submit workflow.report for explicit user confirmation before committing; ordinary chat is not approval. For feedback, model chooses narrowest sufficient workflow.revise by plan validity, not change size: implement for fixes/missing agreed behavior within approved scope, approach, architecture, contracts and acceptance; verify for checks only; changeset for material plan changes with approval; study for essential missing evidence; understand for changed goals/constraints. Reuse approved plan, branches and valid results; do not reopen study/planning merely because changes were requested. Verification and review must repeat after edits. Questions stay in review; ask if ambiguous. Explain target and reason in workflow.revise." + "\n\n" + ChecklistAssessmentGuidance + "\n\n" + WorkflowToolExecutionGuidance,
            "definitionOfReady": [
                AuthorizationReady,"The implementation result and approved ChangeSet are available.", "Verification results for the current implementation are recorded, including failed, blocked or not-run checks."],
            "definitionOfDone": [
                AuthorizationDone,
                ChecklistAssessmentDone,
                "The actual diff has been inspected against the approved scope.",
                "The user receives the implementation, verification results, remaining limitations and ChangeSet link; checklist progress agrees with the evidence.",
                "Passed, failed and not-run checks are clearly distinguished; no unperformed check is claimed as passed."
            ],
            "approval": true,
            "enabled": true
        },
        {
            "id": "commit",
            "after": ["review-implementation"],
            "dependsOn": ["review-implementation"],
            "outputs": ["report"],
            "inputBindings": {},

            "tools": initialStepTools("development", "commit"),
            "title": "Commit changes",
            "instructions": "After verification and explicit user approval of the result, inspect Git status and the actual diff against the recorded task base in every changed repository. Compare the changes with the agreed task, approved ChangeSet and verification results; resolve unexpected changes with the user and preserve unrelated work. Use git.command to stage only the intended paths, inspect the staged diff, and create a local commit with a concise message describing the change. Verify the actual commit hash, committed diff and remaining working-tree state. If no files changed, record that there is nothing to commit. If repository state is unexpected or Git cannot commit, report the blocker. Record each repository, feature branch and commit hash in the ChangeSet execution notes. Batch-update applicable checklist items with changesets.progress and actual evidence; keep blocked or deferred items unchecked. Do not publish here." + "\n\n" + WorkflowToolExecutionGuidance,
            "definitionOfReady": [
                "The current implementation and its verification results have been explicitly approved in Review result."
            ],
            "definitionOfDone": [
                "Each changed repository has a local commit on its task branch with its hash recorded in the ChangeSet, or there were no changes to commit."
            ],
            "approval": false,
            "enabled": true
        },
        {
            "id": "pull-request",
            "after": ["commit"],
            "dependsOn": ["commit"],
            "outputs": ["report"],
            "inputBindings": {},
            "tools": initialStepTools("development", "pull-request"),
            "title": "Create pull request",
            "instructions": "Before publishing, review the actual user messages and agreed constraints, using task memory as needed. Distinguish an explicit decision to keep commits local from a temporary hold or an unresolved choice. \"First show it locally before pushing\" requires revisiting publication after that checkpoint; it is not a permanent ban. A restriction written by the model in a ChangeSet is not, by itself, evidence of an explicit permanent user decision. If the publication decision or release of a hold is unclear, use ask_user to ask whether to publish now or keep the commits local, and wait. Do not complete this step while that choice is pending, or label a temporary hold as a final keep-local decision or a technical blocker. Respect explicit refusals; do not publish or repeat denied proposals. When publication is authorized and no hold remains, use github.pull_request for GitHub or git.pull_request for other remotes; its exact destination, commit and PR-text confirmation still applies. Do not ask a redundant general question when authorization is already explicit. Record confirmed PR/MR URLs, or the published branch and browser link if submission remains manual. Record a genuine technical blocker or an explicit user choice to keep commits local, with its source. Batch-update applicable checklist items with changesets.progress and actual evidence; keep blocked or deferred items unchecked. Skip publication if there are no task changes. Do not merge." + "\n\n" + WorkflowToolExecutionGuidance,
            "definitionOfReady": [
                "Local task commits or a no-changes outcome are documented.",
                "Publication instructions and temporary holds have been checked against the actual user messages."
            ],
            "definitionOfDone": [
                "The ChangeSet records the PR/MR URL, the published branch and browser link, an explicit user decision to keep commits local with its source, a concrete technical publishing blocker, or that there were no changes.",
                "An unresolved publication choice or temporary hold is not reported as a completed publication outcome."
            ],
            "approval": false,
            "enabled": true
        },
        {
            "id": "complete",
            "after": ["pull-request"],
            "dependsOn": ["pull-request"],
            "outputs": ["report"],
            "inputBindings": {},
            "tools": initialStepTools("development", "complete"),
            "title": "Complete development",
            "instructions": "Summarize the outcome for the user in the workflow report. Include the ChangeSet, verification results and limitations, and the actual local commit and PR/MR status for each affected repository. If the user still needs to submit the PR form, say so and include the link. Reporting this final step completes Development. The task stays open for user-selected continuations or explicit task completion.",
            "definitionOfReady": [
                "The ChangeSet records the outcome of the work and the publication decision or blocker."
            ],
            "definitionOfDone": [
                "The final task summary records what changed, what was verified, and the actual commit and publication outcomes."
            ],
            "approval": false,
            "enabled": true
        }
    ]
};

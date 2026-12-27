import { WorkflowToolExecutionGuidance } from './execution-guidance';
import { initialStepTools } from '../../../common/workflow-tool-defaults';
import { WorkflowDefinition } from '../../../common/workflow-service';

export const DevelopmentWorkflow: WorkflowDefinition = {
    "id": "development",
    "version": "1.4.6",
    "name": "Development",
    "description": "Agree on the task, research existing architecture, approve a ChangeSet, implement and verify focused changes, then review the verified result before committing.",
    nextWorkflows: ["development", "code-review"],
    "steps": [
        {
            "id": "understand",
            "tools": initialStepTools("development", "understand"),
            "title": "Understand the task",
            "instructions": "Read the request from the task chat. Describe the problem, desired behavior, scope, exclusions, constraints and observable acceptance criteria. Resolve questions using the conversation and available project information; ask the user about unresolved product decisions instead of guessing. If uncertainty blocks a correct solution, wait for clarification. Present the resulting task brief in chat and obtain explicit user confirmation before studying the implementation. Preserve temporal qualifiers such as \"first\", \"for now\" and \"until\". Separate permanent exclusions from temporary holds; record each hold's condition and when to revisit it. An unresolved future choice stays pending. Never turn a temporary limit into a permanent prohibition or infer one from silence.",
            "definitionOfReady": [
                "The user request and relevant conversation are available."
            ],
            "definitionOfDone": [
                "The problem, desired behavior, scope and exclusions are recorded in a concise task brief.",
                "Constraints and observable acceptance criteria are documented; temporary holds retain their conditions and revisit points.",
                "Blocking ambiguities are resolved; remaining assumptions are explicitly stated.",
                "The task brief is presented in chat for user approval."
            ],
            "approval": true,
            "enabled": true
        },
        {
            "id": "study",
            "tools": initialStepTools("development", "study"),
            "title": "Study the project",
            "instructions": "Use the approved brief to identify affected repositories, components and dependencies. Search context.index by task terms and architecture responsibilities; load relevant context.get cards, reuse valid task evidence and verify it against current source. Record missing or stale context. For affected boundaries, record layers, contract ownership, allowed dependency directions, implementation ownership and composition points, citing representative source examples. Inspect imports, public parameter/return types and construction patterns; distinguish intended conventions from existing violations. Do not infer rules from directory names alone or copy a violation as precedent. Resolve conflicting rules or undocumented exceptions through focused research or ask_user. Record the impact map, relevant data/integration contracts, tests, risks and unknowns. Inspect current/default or agreed base branches, staged/unstaged changes, untracked files and conflicts. Ask about unexpected branches, unrelated changes or conflicts; never discard, stash or commit another change automatically. Do not edit implementation during study. On rework reuse valid findings and inspect only changed or missing evidence; do not repeat the full study when the approved approach remains supported." + "\n\n" + WorkflowToolExecutionGuidance,
            "definitionOfReady": [
                "The user has approved the task brief.",
                "Connected repositories and relevant project context are accessible."
            ],
            "definitionOfDone": [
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
            "resultChecks": ["changeset-plan"],
            "tools": initialStepTools("development", "changeset"),
            "title": "Prepare the ChangeSet",
            "instructions": "On the first pass, create a task-specific Markdown file under changesets/ with a unique descriptive filename. On rework, read and revise that existing task ChangeSet instead of creating another plan. Describe the problem, key idea, scope and exclusions, current approach, proposed changes per repository/module/file or symbol, dependencies, data/API impacts, planned base and feature branches, risks and verification plan. State the expected behavior and acceptance criteria precisely. Reference the studied project patterns and source examples. Distinguish confirmed implementation targets from provisional ones; resolve blocking uncertainty rather than inventing file locations. Include a scoped checklist of changes and verification items. Keep each independently verifiable outcome in its own Markdown task-list item. Show the user a concise summary and a link to the saved Markdown file in chat, then wait for explicit approval of this revision. Reopen this step only for a material change to the agreed scope, approach, architecture, contracts or acceptance criteria. In-scope fixes keep the approved plan and return directly to implement; code size alone does not determine the target. Keep each constraint traceable to the user's actual request and preserve its duration or release condition. Separate implementation scope from pending publication decisions. Do not copy a temporary hold into permanent exclusions, or treat approval of a model-written plan as a new explicit user decision to prohibit publication. Revisit the decision at its stated checkpoint; resolving an anticipated publication choice alone does not require replanning implementation. For each new or changed boundary, identify its layer, contract owner, allowed dependencies, implementation and composition point with source references. Plan a boundary verification item. Check whether adapter-specific types cross the project's documented boundaries.",
            "definitionOfReady": [
                "The task brief is approved and project research is complete.",
                "Affected repositories, modules, existing patterns and relevant Git state are known.",
                "Blocking product and technical questions have been resolved."
            ],
            "definitionOfDone": [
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
            "tools": initialStepTools("development", "prepare-git"),
            "title": "Prepare feature branches",
            "instructions": "After ChangeSet approval, recheck Git state in every repository that will be changed. On a repeat pass, revalidate the recorded task branch with git.prepare_branch instead of creating another branch. Inspect the actual diff against the recorded base and compare it with the agreed task; preserve unrelated changes and resolve uncertainty with the user. For initial branch creation, Require a clean working tree, including staged/unstaged changes, untracked files and no merge/rebase conflicts. Verify the agreed base branch: use the repository default (main or master) or an explicitly agreed alternative; do not assume the branch is named master. If the tree is dirty, the current branch is unexpected or base freshness cannot be established, stop, explain the state and ask the user to resolve or approve a specific course of action. Never automatically reset, clean, stash, commit or overwrite existing work. Once each repository is clean and on the agreed current base, create and check out a new task-specific feature branch, without reusing or overwriting an existing branch. Record the actual base commit and feature branch for every affected repository in the ChangeSet. If setup only partly succeeds, report the partial state and stop before implementation. Batch-update applicable checklist items with changesets.progress and actual evidence; keep blocked or deferred items unchecked." + "\n\n" + WorkflowToolExecutionGuidance,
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
            "tools": initialStepTools("development", "implement"),
            "title": "Implement the ChangeSet",
            "instructions": "Implement only the approved ChangeSet on the prepared feature branches. Use the studied project context, architecture boundaries, existing patterns and implementation examples. Make focused changes sufficient for the acceptance criteria; avoid unrelated refactoring, speculative abstractions, new dependencies or extra functionality. Add or adjust relevant tests with the code. Preserve other work; if unexpected edits appear, stop and clarify ownership. If a material scope, architecture or contract change is needed, update the ChangeSet and request user approval before proceeding. Use changesets.progress with current item IDs and both digests to batch-update the checklist. Record actual evidence; implemented is not verified done. Reopen affected items on rework. Keep execution notes accurate. Do not claim edits that were not performed or automatically commit, push or merge. For in-scope rework, keep the approved ChangeSet and prepared task branches; update notes and progress without rewriting the approved plan. Then repeat verify and review-implementation. Check changed imports, fields, constructors and public parameter/return types against the studied boundary rules. Inject implementations at the verified composition point. Check whether interfaces leak concrete types across a boundary the project intends to keep abstract. Do not copy existing violations as precedent." + "\n\n" + WorkflowToolExecutionGuidance,
            "definitionOfReady": [
                "The current ChangeSet revision is explicitly approved.",
                "Feature-branch preparation is complete for every repository to modify.",
                "The required project context, source references and relevant permissions are available."
            ],
            "definitionOfDone": [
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
            "dependsOn": ["implement"],
            "reworkTargets": ["understand", "study", "changeset", "prepare-git", "implement", "verify"],
            "tools": initialStepTools("development", "verify"),
            "title": "Verify the result",
            "instructions": "Verify each acceptance criterion against the approved ChangeSet and final diff, including missing changes, unrelated edits and studied architecture rules. Run relevant available tests, type checks, lint, builds and affected user-visible or cross-repository scenarios. For fixes, check original and corrected behavior when feasible. Record commands/scenarios, actual results and evidence; distinguish new failures from baseline problems. Run a distinct architecture pass over changed imports, fields, constructors, public parameter/return types and wiring. Trace contract -> adapter -> composition against studied rules. Record evidence, violations and unverified boundaries; passing builds/tests alone do not prove architectural conformance. For in-scope defects, use workflow.revise to return directly to implement, keeping the approved plan and branches; repeat verify and review-implementation after edits. Reopen changeset only for a material scope, approach, architecture, contract or acceptance change. Reopen study for missing essential evidence, or understand for changed goals/constraints. Choose by plan validity, not code size. Checks without edits stay on verify. Batch-update existing checklist items through changesets.progress using current IDs and both digests. Mark done only with actual evidence; reopen failed or affected items. Report failed, blocked, deferred and not-run checks honestly; do not check them off. Save a concise verification report in chat and ChangeSet notes for Review result. Do not automatically commit, push, deploy or merge." + "\n\n" + WorkflowToolExecutionGuidance,
            "definitionOfReady": [
                "The implementation result and relevant tests are available; user confirmation of the result follows verification.",
                "Acceptance criteria and the required verification environment are known."
            ],
            "definitionOfDone": [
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
            "title": "Review result",
            "tools": initialStepTools("development", "review-implementation"),
            "dependsOn": ["verify"],
            "reworkTargets": ["understand", "study", "changeset", "implement", "verify"],
            "reviewEvidence": ["repository-source"],
            "instructions": "Review the verified implementation against the approved ChangeSet and current Git diff. Present a concise Markdown summary of changes, actual verification results, remaining risks or limitations and the ChangeSet link. Distinguish passed, failed and not-run checks. The engine adds the factual changed-file list and pins the reviewed source state. Do not edit code or run checks here. Submit workflow.report for explicit user confirmation before committing. Never treat ordinary chat as approval.\nFor feedback, the model chooses the narrowest sufficient configured workflow.revise target according to whether the approved plan remains valid, not the number of changed lines:\n- implement: fixes, wording, layout or missing agreed behavior within the approved scope, approach, architecture, contracts and acceptance criteria. Reuse the approved ChangeSet and prepared task branches; do not reopen study or changeset solely because changes were requested. Verification and result review must repeat after edits.\n- verify: repeat or extend checks without code changes.\n- changeset: scope, approach, architecture, contracts or acceptance criteria require a material plan revision; amend the existing task ChangeSet and obtain approval before implementation.\n- study: current evidence is insufficient to choose a solution safely; research only the unknown affected areas, then revise the existing plan if necessary.\n- understand: the agreed problem, goals or constraints need clarification or a new agreement.\nQuestions stay in this review. If feedback is ambiguous, ask for clarification instead of automatically reopening planning. Explain the chosen target and reason in workflow.revise. Preserve valid earlier results and existing work." + "\n\n" + WorkflowToolExecutionGuidance,
            "definitionOfReady": ["The implementation result and approved ChangeSet are available.", "Verification results for the current implementation are recorded, including failed, blocked or not-run checks."],
            "definitionOfDone": [
                "The actual diff has been inspected against the approved scope.",
                "The user receives the implementation, verification results, remaining limitations and ChangeSet link; checklist progress agrees with the evidence.",
                "Passed, failed and not-run checks are clearly distinguished; no unperformed check is claimed as passed."
            ],
            "approval": true,
            "enabled": true
        },
        {
            "id": "commit",
            "dependsOn": ["review-implementation"],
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

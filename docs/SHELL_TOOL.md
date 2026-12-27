# Shell preflight and output handling

Shell is an IDE-installed handler with the public method `shell.run`. It uses the same executor, policy, workflow selection, execution history, cancellation and authorization interfaces as other tools. There is no Shell-specific branch in the runtime. Its installed middleware supplies local preflight assessment and approval escalation.

## Policy and preflight

Every invocation accepts only `operations[]`, including for a single script, and receives one local structured assessment of the complete batch before any operation starts. There is no single-script input or alternate legacy method. The assessment returns grounded dangerous-operation findings and a compact summary. The local model receives every exact script with its operation ID, declared repository and dependencies, plus a bounded purpose label. Environment labels, identities, variable names and values are excluded from inference to avoid inferring production mutations from profile metadata. The engine still binds the exact environment revision to preparation and authorization. Unavailable code, environment names and variable presence alone are not dangerous-operation findings.

- Deny blocks execution.
- Ask requires approval for every exact Shell invocation, including executions with broader tool preauthorization.
- Allow runs ordinary builds, tests, application launches and local implementation work automatically. Only concrete findings of dangerous operations require approval: production mutation, destructive actions, secret extraction, sensitive data transfer/disclosure or privilege escalation.

Mandatory checks return a decision and specific reasons: production mutations, destructive actions, secret extraction, sensitive data transfer/disclosure or privilege escalation. Each finding must quote an exact fragment of the reviewed input and explain the dangerous operation. General possibilities, unknown effects/output and uncertainty alone never escalate Allow. An exact fragment grounds the finding in the input; it does not prove that the local model interpreted the command correctly. The generic middleware contract composes those decisions with Allow/Ask/Deny; an Allow cannot weaken an independent Ask or Deny. There is no severity scale or configurable minimum score. Reasons participate in the authorization fingerprint and are shown in chat.

Assessments are persisted as typed middleware/version-bound action data, separate from presentation. They participate in the exact authorization fingerprint along with script arguments, repository/source state, executable identity and selected environment revision. The local inference request supplies an exact JSON schema; malformed output gets one bounded correction attempt without executing the script. Proposed dangerous findings receive a separate evidence check which rejects hypotheses about unavailable code, retaining only concretely supported findings with checked categories. A malformed evidence check also has one bounded correction attempt. Missing, still-malformed or outdated assessments fail closed. Model or UI prose cannot grant execution permission. Cancellation during review prevents execution.

## Execution and output

Scripts are inline Bash text up to 4 KiB, executed in a separate process with profiles disabled, a private temporary home/cache, a 120-second deadline and bounded output. The working directory is a registered repository. Source, repository, script, environment or executable changes invalidate preparation.

**Shell has no post-execution AI output scan or AI redaction.** Results can include sensitive values that preflight failed to predict. The approval card discloses this and approving accepts the assessed execution/disclosure risk for that invocation. Preflight is not a guarantee of harmless output.

The shared deterministic masking of known project environment secrets remains in effect; it does not invoke a model and cannot detect arbitrary personal data or unknown credentials. The same deterministic protection applies to other project tools; there is no built-in post-execution AI filtering. Preflight output mode is declared by installed middleware and scoped to the invocation, never chosen through model arguments.

Stop terminates the process group. Completed effects are not rolled back; scripts are not automatically replayed after errors. macOS/Linux use installed Bash; Windows uses Git for Windows/MSYS2 Bash. WSL and PowerShell are not silently substituted. Commands inside a script must be available on the host.

## Scope

A working directory and AI assessment are not filesystem or network isolation. Shell and custom executable handlers run with host-user permissions. Files methods retain registered-root, realpath, regular-file, symlink and hardlink boundaries. Git and Docker retain their technical argument/path boundaries. None of those validations makes arbitrary Bash an OS sandbox.

Project access overrides remain distinct from IDE defaults. Local review is an opt-in middleware capability rather than a global property of every tool. Full workflow and tool approvals, history and context remain under the engine's control.

## Batch execution

Each operation declares `id`, `repository`, `script` and `dependsOn` (an empty array means independent). Up to eight operations share a 4 KiB script budget, 120-second whole-batch deadline and 32 KiB process-output budget divided between operations. The generic dependency scheduler runs up to four ready operations concurrently. A failed operation skips dependents while independent operations can finish. Each operation has its own Bash process and temporary home; files in the registered repositories can be shared, but shell variables do not carry between operations.

The local middleware reviews all scripts in one assessment, including combined effects, and maps exact evidence to operation IDs. A malformed assessment may receive one correction; a valid batch does not trigger per-operation inference. All operations share the invocation's selected environment and installed Shell execution policy. Ask requires one approval of the entire batch, Deny blocks all operations, and concrete findings can escalate Allow. The authorization fingerprint includes scripts, dependencies, repositories, source snapshots, middleware and environment revision. All target repositories are resolved before assessment and revalidated under the shared resource lease before execution. External filesystem/network access remains subject to the existing host-process warning; Bash is not an OS isolation boundary.

Dependencies are model decisions, not inferred from script text. The model must order conflicting operations and must not batch across an unresolved user decision or a workflow approval. The scheduler does not waive policy or approvals. Results retain input order and operation IDs, with separate exit codes, output, timeout/cancellation or skipped status. The parent execution reports failure when any operation fails; cancelling it stops active process groups and prevents pending operations from starting. Completed effects are not rolled back. No result is sent to a local model for filtering.

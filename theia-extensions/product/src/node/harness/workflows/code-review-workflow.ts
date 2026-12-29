import { WorkflowAuthorizationGuidance, AuthorizationReady, AuthorizationDone } from './authorization-guidance';
import { WorkflowToolExecutionGuidance } from './execution-guidance';
import { ContextReadTools, McpWorkflowTools } from '../../../common/workflow-tool-defaults';
import { WorkflowDefinition, WorkflowStep } from '../../../common/workflow-service';

const readTools = [
    'builtin.repositories#list', 'builtin.repositories#browse', 'builtin.files#search',
    'builtin.files#read', 'builtin.files#find', ...ContextReadTools, ...McpWorkflowTools,
    'builtin.git#status', 'builtin.git#diff', 'builtin.git#command',
    'builtin.changesets#list', 'builtin.changesets#read'
];
const step = (id: string, title: string, instructions: string, ready: string[], done: string[]): WorkflowStep => ({
    id, title, instructions: instructions + '\n\n' + WorkflowToolExecutionGuidance, tools: [...readTools],
    definitionOfReady: ready, definitionOfDone: done, approval: false, enabled: true
});

export const CodeReviewWorkflow: WorkflowDefinition = {
    id: 'code-review', version: '2.1.0', name: 'Code Review',
    description: 'Review correctness, architecture, project conventions and verification; agree a concrete remediation report before further development.',
    nextWorkflows: ['development'],
    steps: [
        step('scope', 'Identify the change',
            'Read the preceding workflow overview and relevant reports using task memory. Identify the actual repositories, ChangeSets, base and reviewed HEAD commits, branch and working-tree state. Review the intended change range, including local changes where relevant; do not assume HEAD alone contains the whole change. Resolve missing scope with ask_user. Record the precise review baseline and exclusions. Do not edit source files or mutate Git state.' + '\n\n' + WorkflowAuthorizationGuidance,
            [AuthorizationReady, 'The task request or preceding workflow results are available.'],
            [AuthorizationDone, 'Affected repositories, ChangeSets, review base and HEAD, local changes and exclusions are recorded.', 'Any ambiguity that would change the review scope is resolved.']),
        step('architecture', 'Study architecture and project conventions',
            'Search context.index in each affected repository using task terms, responsibilities and architecture concepts; follow matching pages and load relevant cards with context.get, then verify them against affected code and representative neighboring implementations. Identify module responsibilities, dependency direction, layering, data access, events, error handling, security boundaries and established testing patterns as applicable. Separate documented project conventions from personal preferences. Identify relevant interfaces, callers and consumers across repositories. For affected boundaries, record layers, contract owners, allowed dependencies, implementation owners and composition points with current source examples. Inspect imports and public signatures. Distinguish intended conventions from existing violations; do not infer an exception from nearby code. Resolve or explicitly report conflicting rules. Do not rewrite architecture or add speculative recommendations.',
            ['The review range and affected repositories are identified.'],
            ['Affected modules and their responsibilities, architectural constraints and existing implementation patterns are identified with source evidence.', 'Affected dependency directions, contract owners, implementations and composition points are recorded with source evidence; undocumented exceptions and conflicts remain explicit.', 'Relevant saved topics have been searched and loaded, or missing, unavailable or stale context is explicitly recorded.']),
        step('review', 'Review correctness and architectural fit',
            'Inspect the scoped diff and necessary surrounding code, callers and tests. Check behavior against the approved task and ChangeSet, regressions, edge cases, dependency boundaries, compatibility, security, unnecessary complexity and adherence to verified project patterns. Record only actionable evidence-backed findings, not stylistic preferences. Give each finding a stable ID, severity, repository and file/line reference, concrete failure or architectural violation, evidence and a focused correction. Distinguish confirmed defects from questions and optional suggestions. Compare saved checklist statuses with actual source and verification evidence; report discrepancies without modifying the development plan. Record verification and its limits; never claim unperformed checks. Perform a distinct architecture pass over the actual diff: trace each changed dependency through imports, fields, constructors, public parameter/return types, implementation creation and composition. Check implementation-type leakage against the project\'s documented abstraction boundaries. Compare with verified project rules, not personal preferences or existing violations. Cite the rule, source and offending symbol for each deviation; record checked boundaries and limitations even when there are no findings. Passing tests alone do not prove architectural conformance. Use read-only tools. Missing execution tools can be requested explicitly; never edit source during review.',
            ['Review scope and relevant architecture and project conventions are understood.'],
            ['Concrete findings or an explicit no-findings result are recorded with evidence and severity.', 'Acceptance criteria, affected contracts and verification gaps were reviewed without changing source.', 'A separate source-backed architecture pass covers the changed boundaries; no-findings conclusions identify what was checked and what remains unverified.']),
        {
            ...step('report', 'Agree review report and remediation plan',
                'Save a NEW Markdown review report in changesets/ with a distinct filename; do not overwrite the development plan. Include scope, exact reviewed revisions and working-tree state, architectural assessment, findings ranked by severity and stable ID, repository/file/line references, impact and evidence. For each proposed correction list the precise files, intended change, acceptance criteria and targeted verification. Separate required corrections, open questions and optional suggestions. Exclude unagreed work; ask_user if a selection is needed. Use the report ChangeSet scope for exact proposed source files, or [] if no changes are proposed. Include the architecture rules and boundaries actually checked, supporting source references, unverified boundaries, other checks and limitations. A no-findings conclusion requires recorded coverage; never claim an architectural pass from tests alone. Link the report artifact and present only a concise Markdown summary in chat. Submit for the engine approval; discussion and requested report revisions are supported. Approval accepts this report and proposed remediation scope, not execution or deployment. After approval offer the configured Development continuation if fixes are needed; it must establish its own Ready criteria and approved implementation plan. Never start corrections automatically.',
                [AuthorizationReady, 'The scoped review and evidence-backed findings are available.'],
                [AuthorizationDone, 'The report and proposed remediation are checked for conflicts with the latest user decisions before approval.', 'A saved, linked report identifies reviewed revisions, findings and limitations, or explicitly states no actionable findings.', 'Every proposed fix has a concrete file scope, intended result and verification plan; optional suggestions are clearly separated.', 'A concise summary and the report link are presented for user approval before any correction workflow starts.']),
            tools: [...readTools, 'builtin.changesets#write'], approval: true,
            reviewEvidence: ['repository-source'], reworkTargets: ['scope', 'architecture', 'review', 'report']
        }
    ].map((item,index,steps)=>({...item,after:index?[steps[index-1].id]:[],dependsOn:index?[steps[index-1].id]:[],outputs:item.id==='report'?['report','artifacts']:['report'],inputBindings:{}}))
};

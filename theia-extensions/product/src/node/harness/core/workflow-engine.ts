import { BuiltinResultOutputs, dependencyOutputs, resultOutputs } from './workflow-results';
import { ConversationContinuation, TaskContinuationOption } from '../../../common/task-continuation';
import { acceptanceSchema, updateAcceptance, invalidateAcceptance } from './task-acceptance';
import { WorkflowFeature, StepResultValidator } from './workflow-features';
import { familyReferences } from './tool-families';
import { WorkflowToolScope } from './workflow-tool-scope';
import { resourceAccess, scopeAccess } from './tool-access';
import { isTaskClosed, Task } from '../../../common/task-service';
import { randomUUID } from 'crypto';
import { CriterionResult, WorkflowArtifact, WorkflowOperation, WorkflowStepResult, WorkflowRun, WorkflowObservation } from '../../../common/workflow-run';
import { materializeSteps, nextUnresolvedStep, reopenStep, stepOrder, stepDependencies, resultInputs, resultIsCurrent, transitionPhase } from './workflow-machine';
import { WorkflowService, WorkflowView, editableStep, workflowNextIds, WorkflowEvidenceProvider } from '../../../common/workflow-service';
import { HarnessStore, ToolContext, ToolRegistry } from './contracts';
import { WorkflowArtifactSource, noWorkflowArtifacts } from './workflow-artifacts';
import { SafeToolError } from './tool-errors';
import { InteractionManager } from './interactions';
import { InteractionRequest, InteractionResponse, ToolInteraction } from '../../../common/interaction';
import { WorkflowToolAccess } from './workflow-tool-access';

export interface WorkflowObserver extends WorkflowEvidenceProvider { context?(task: Task): Record<string, unknown>; comparisons?(task: Task, signal: AbortSignal): Promise<import('../../../common/workflow-run').ResourceComparison[]>; capture(task: Task, signal: AbortSignal): Promise<WorkflowObservation>; }
export class WorkflowEngine {
    private supports(task: Task, context: ToolContext, operation: WorkflowOperation): boolean {
        return !!this.tools && new WorkflowToolScope(this.tools).entries(task, context).some(item => item.executor.workflowOperations?.includes(operation));
    }
    private readonly interactions: InteractionManager;
    constructor(readonly store: HarnessStore, private readonly definitions: WorkflowService, private readonly tools: ToolRegistry, private readonly observers: readonly WorkflowObserver[] = [], private readonly artifacts:WorkflowArtifactSource=noWorkflowArtifacts, private readonly features: readonly WorkflowFeature[] = [], private readonly resultValidators: readonly StepResultValidator[] = []) { this.interactions = new InteractionManager(store); if (new Set(observers.map(observer => observer.id)).size !== observers.length) throw new Error('Duplicate workflow observer.'); if (new Set(features.map(item => item.id)).size !== features.length || new Set(resultValidators.map(item => item.id)).size !== resultValidators.length) throw new Error('Duplicate workflow feature.'); }
    private save(task: Task, event: string, data: Record<string, unknown> = {}): void { task.updatedAt = Date.now(); this.store.putTask(task); this.store.event(task.id, undefined, event, { step: task.workflow?.index, revision: task.workflow?.revision, ...data }); }
    private transcript(task: Task, text: string, runId?: string): void {
        const messages = this.store.messages(task.id); const last = messages[messages.length - 1];
        if (runId && last?.role === 'assistant' && last.runId === runId && last.text.trim() === text.trim()) return;
        this.store.putMessage({ id: randomUUID(), taskId: task.id, runId, role: 'assistant', text, createdAt: Date.now(), localOnly: true });
    }
    async select(taskId: string, choice: string, routing = false, request?: InteractionRequest): Promise<void> {
        const task = this.store.task(taskId);
        if(this.tools.behaviors.forTask(task).workflows===false)throw new SafeToolError('This task kind does not support workflows.');
        if (routing && task.workflow?.phase === 'completed') {
            const source = task.workflow.instanceId;
            if (choice === ConversationContinuation.id) {
                if (!request || this.store.interaction(request.id).state !== 'pending') throw new SafeToolError('This continuation choice is no longer pending.');
                this.continueConversation(taskId, request.id, source); return;
            }
            const view = await this.followUpDefinition(task, choice);
            if (!request || this.store.interaction(request.id).state !== 'pending') throw new SafeToolError('This workflow choice is no longer pending.');
            this.continue(taskId, view, request.id, source);
            return;
        }
        const canSelect = () => { const current = this.store.task(taskId); return !this.store.messages(taskId).length && !this.store.runs(taskId).length && !current.workflow?.results.length && !current.workflow?.pending && !current.workflow?.ready; };
        if (isTaskClosed(task)) throw new SafeToolError('This task is closed.');
        if (routing ? task.workflowMode !== 'auto' || !!task.workflow : !canSelect()) throw new SafeToolError('Choose a workflow before sending the first message.');
        if (['chat', 'auto'].includes(choice) && (!routing || choice === 'chat')) { task.workflowMode = choice as 'chat' | 'auto'; delete task.workflow; this.save(task, 'workflow.mode'); return; }
        const view = await this.definitions.get(task.projectPath, choice);
        const latest = this.store.task(taskId);
        if (request && this.store.interaction(request.id).state !== 'pending') throw new SafeToolError('This workflow choice is no longer pending.');
        if (isTaskClosed(latest) || (routing ? !!latest.workflow : !canSelect())) throw new SafeToolError('The task changed while selecting its workflow.');
        const steps = materializeSteps(view.steps.map(editableStep));
        if (!steps.length) throw new SafeToolError('This workflow has no enabled steps. Add a step before starting it.');
        latest.workflowMode = 'selected'; latest.workflow = this.snapshot(view, routing ? 'active' : 'draft');
        this.save(latest, routing ? 'workflow.started' : 'workflow.selected');
    }
    snapshot(view: WorkflowView, phase: 'draft' | 'active' = 'draft'): WorkflowRun {
        const steps = materializeSteps(view.steps.map(editableStep));
        if (!steps.length) throw new SafeToolError('This workflow has no enabled steps.');
        return { instanceId: randomUUID(), startedAt: Date.now(), nextWorkflows: workflowNextIds(view.nextWorkflows), id: view.id, name: view.name, definitionRevision: view.revision, steps, index: 0, phase, revision: 1, results: [], state: {} };
    }
    async followUpOptions(task: Task): Promise<TaskContinuationOption[]> {
        if (isTaskClosed(task) || task.workflow?.phase !== 'completed') return [];
        const result: TaskContinuationOption[] = [];
        for (const id of workflowNextIds(task.workflow.nextWorkflows)) {
            const target = await this.definitions.get(task.projectPath, id);
            if (target.steps.some(step => step.enabled)) result.push({
                kind:'workflow', id: target.id, name: target.name, description: target.description,
                stepCount: target.steps.filter(step => step.enabled).length, updatedAt: target.updatedAt
            });
        }
        return [...result, ConversationContinuation];
    }
    /** Explicit settings refresh only: completed evidence stays immutable and no workflow starts. */
    async refreshContinuations(taskId: string, workflowRunId: string): Promise<Task> {
        const source = this.store.task(taskId); const workflow = source.workflow;
        if (isTaskClosed(source) || workflow?.phase !== 'completed' || workflow.instanceId !== workflowRunId) throw new SafeToolError('Choose the current completed workflow before refreshing its continuations.');
        const previous = JSON.stringify(workflow.nextWorkflows);
        const definition = await this.definitions.get(source.projectPath, workflow.id);
        const ids = workflowNextIds(definition.nextWorkflows);
        const choices: { id: string; label: string; description: string }[] = [];
        for (const id of ids) {
            const target = id === definition.id ? definition : await this.definitions.get(source.projectPath, id);
            if (!target.steps.some(step => step.enabled)) throw new SafeToolError('A continuation needs at least one enabled step.');
            choices.push({ id: target.id, label: target.name, description: target.description });
        }
        choices.push({id:ConversationContinuation.id,label:ConversationContinuation.name,description:ConversationContinuation.description});
        return this.store.transaction(() => {
            const task = this.store.task(taskId); const current = task.workflow;
            if (isTaskClosed(task) || current?.phase !== 'completed' || current.instanceId !== workflowRunId || JSON.stringify(current.nextWorkflows) !== previous) throw new SafeToolError('Workflow continuations changed during refresh. Reload before trying again.');
            if (this.store.runs(taskId).some(run => ['running', 'awaiting_approval'].includes(run.state))) throw new SafeToolError('Wait for the current run or approval before refreshing continuations.');
            const pending = this.store.interactions(taskId).filter(item => item.kind === 'workflow_selection' && item.state === 'pending' && item.workflowRunId === workflowRunId);
            current.nextWorkflows = ids;
            for (const request of pending) {
                this.store.event(taskId, request.runId, 'workflow.selection_refreshed', { interactionId: request.id, previousQuestion: request.question, previousRecommendedId: request.recommendedId, nextWorkflows: ids });
                request.question = { question: 'Workflow continuations have been updated. Choose how to continue this task.', options: choices };
                delete request.recommendedId;
                this.store.putInteraction(request);
            }
            this.save(task, 'workflow.continuations_refreshed', { workflowRunId, settingsRevision: definition.revision, nextWorkflows: ids });
            return task;
        });
    }
    async followUpDefinition(task: Task, workflowId: string): Promise<WorkflowView> {
        if (isTaskClosed(task) || task.workflow?.phase !== 'completed') throw new SafeToolError('Complete the current workflow before choosing its continuation.');
        if (!(await this.followUpOptions(task)).some(option => option.kind==='workflow' && option.id === workflowId)) throw new SafeToolError('This workflow is not configured as a completion action.');
        return this.definitions.get(task.projectPath, workflowId);
    }
    /** A completed workflow becomes immutable history; no tool action is started here. */
    continueConversation(taskId: string, requestId: string, sourceId: string): Task {
        return this.store.transaction(() => {
            const task = this.store.task(taskId), workflow = task.workflow;
            if (isTaskClosed(task) || workflow?.phase !== 'completed' || workflow.instanceId !== sourceId) throw new SafeToolError('Complete the current workflow before continuing without it.');
            if (this.store.runs(taskId).some(run => ['running','awaiting_approval'].includes(run.state))) throw new SafeToolError('Wait for the current run or approval before changing execution mode.');
            const archived = structuredClone(workflow);
            archived.continuation = {kind:'conversation',requestId,at:Date.now()};
            task.workflowHistory = [...task.workflowHistory || [], archived];
            delete task.workflow; task.workflowMode = 'chat'; task.state = 'idle';
            this.interactions.invalidate(task.id, item => item.id !== requestId);
            this.save(task, 'workflow.continued_without', {sourceWorkflowRunId:sourceId,requestId});
            this.transcript(task, 'Continuing without workflow. Tool policies and approvals still apply.');
            return task;
        });
    }
    continue(taskId: string, view: WorkflowView, requestId: string, sourceId: string): Task {
        return this.store.transaction(() => {
            const task = this.store.task(taskId);
            if (isTaskClosed(task) || task.workflow?.phase !== 'completed' || task.workflow.instanceId !== sourceId || !task.workflow.nextWorkflows.includes(view.id)) throw new SafeToolError('The workflow continuation changed. Refresh its available actions.');
            const next = this.snapshot(view, 'active');
            next.input = { workflowRunId: sourceId, requestId };
            task.workflowHistory = [...task.workflowHistory || [], task.workflow];
            task.workflow = next; task.workflowMode = 'selected'; task.state = 'idle';
            this.interactions.invalidate(task.id, item => item.id !== requestId);
            this.save(task, 'workflow.started', { workflowRunId: next.instanceId, sourceWorkflowRunId: sourceId });
            this.transcript(task, `**${view.name}** · Workflow started.`);
            return task;
        });
    }
    start(taskId: string): void {
        const task = this.store.task(taskId);
        if (task.workflow?.phase === 'draft') { transitionPhase(task.workflow, 'start'); this.save(task, 'workflow.started'); }
    }
    baselineContext(task: Task): object[] { return this.observers.flatMap(observer => observer.context ? [{ provider: observer.id, ...observer.context(task) }] : []); }
    async instructions(task: Task): Promise<string> { const parts = await this.prompt(task); return parts.stable + "\n" + parts.current; }
    async prompt(task: Task): Promise<import('./context').ModelInstructions> {
        if (!task.workflow && task.workflowMode === 'auto') return { stable: '', current: familyReferences(`WORKFLOW SELECTION: assess the user's first message and recommend a suitable saved workflow using workflow_route with its id and a short reason in the user's language. Available processes: ${JSON.stringify(await this.definitions.list(task.projectPath))}. Recommend id "chat" for work or discussion that does not need ordered workflow steps. This proposes a choice; ONLY the user's selection starts the workflow or conversation. Do not execute the task, inspect repositories, or answer it before selection. If the request is too ambiguous to recommend a process, ask one clarifying question with ask_user. A workflow_route call must be the only tool call in its response.`,this.tools.families) };
        const workflow = task.workflow; if (!workflow) return {stable:'',current:task.workflowMode==='chat'?'WORKING WITHOUT WORKFLOW: follow the user request using available project tools. No workflow step is active. Tool policies, required approvals and task acceptance still apply. Previous workflow results remain historical evidence; use task memory when needed and recheck current repository state before new actions.':''};
        if (workflow.phase === 'completed') return { stable: '', current: familyReferences(`WORKFLOW COMPLETED: ${workflow.name}. Task acceptance: ${JSON.stringify(task.acceptance)}. The task remains open. Discuss the user's feedback without executing repository changes or treating messages as approval. Use workflow_route to propose another workflow or id "chat" to continue without one; only the user's explicit selection changes the execution mode. Configured continuations: ${JSON.stringify(await this.followUpOptions(task))}. The user can also finish the task using its completion button. Read historical evidence with task memory when needed.`,this.tools.families) };
        const step = editableStep(workflow.steps[workflow.index]);
        const evidence = { userMessages: this.store.messageRecords(task.id).filter(item => item.role === 'user').slice(-10).map(item => ({ id: item.id, text: item.text.slice(0, 800) })), actions: this.store.runs(task.id).flatMap(run => this.store.actions(run.id)).filter(action => action.state === 'succeeded').slice(-30).map(action => ({ id: action.id, tool: action.tool, ...(action.method?{method:action.method}:{}) })) };
        const discussion = workflow.phase === 'review' && workflow.discussion ? `REVIEW DISCUSSION: the user sent a message about the pending result. Classify its intent. For a question, answer concisely in ordinary chat and remain on this review; a message is permitted in this mode. For an explicit request to change work, use workflow_revise to select a configured rework target and record the requested changes. If scope changes, reopen the relevant agreement/plan step instead of silently editing beyond its scope. If ambiguous, ask_user. Never treat prose as approval. Pending result revision ${workflow.pending?.revision} stays unapproved. Source mutations, execution and publishing are forbidden during discussion; transition first.\n` : '';
        return { current: discussion + familyReferences(`ACTIVE WORKFLOW (persisted snapshot): ${JSON.stringify({ id: workflow.id, workflowRunId: workflow.instanceId, name: workflow.name, phase: workflow.phase, revision: workflow.revision, current: step, rework: workflow.rework, decisions:workflow.decisions?.slice(-10), acceptance: task.acceptance, baselineContext: this.baselineContext(task), priorResults: workflow.results.map(result => ({ step: result.stepId, revision: result.revision, inputs: result.inputs, artifacts: result.artifacts, approved: !!result.approvedAt, current:resultIsCurrent(workflow,result), outputs:resultOutputs(workflow.steps.find(step=>step.id===result.stepId)!) })), retiredReports: workflow.history?.slice(-10).map(entry => ({ id: `${entry.result.stepId}@${entry.result.revision}`, reason: entry.reason })), evidence })}`,this.tools.families), stable: familyReferences(`Work only on this step. Use workflow_ready to assess every Ready criterion before performing mutations. Use successful action IDs or user-message IDs as references; do not invent evidence. Use ask_user for questions and clarifications, and workflow_decide for exact current-step approvals. Never request a decision only in ordinary chat or workflow_report. Supply 2–5 meaningful options, or options: [] for an open-ended answer. The engine pauses until the real user answers; stay on this step. For a technical blocker that cannot be resolved by a user answer, use workflow_report with status blocked. Outside REVIEW DISCUSSION, this is an executing workflow: a standalone message is not a permitted end-of-turn outcome. Include the next tool call, ask_user for a question, or workflow_report for a step result/blocker. Narrative text may accompany tool calls as commentary; it never creates a wait, approves a result or advances a step. Explicit interaction requests and step results control those transitions. The summary in workflow_report is shown directly to the user. Write it in the user’s language as 2–5 short Markdown bullets, aiming for at most 900 characters. Describe the outcome, a material blocker or risk, and what comes next. Format file paths and commands as inline code. Detailed logs and criterion-by-criterion evidence belong in saved artifacts and criterion assessments. Prior step reports are stored in task memory; use task_memory_read_step to retrieve a specific report when needed. For a finished step, call workflow_report with status completed, a concise result, every Done criterion and saved artifact paths where relevant. Criteria statuses are met, unmet or not_applicable; explain each. Only the engine advances steps and obtains required approvals. Never interpret ordinary chat text as approval. Keep decisions that belong to the current step within it, according to its instructions. Use workflow_decide for a version-bound approval inside this step; it never completes the step or grants tool permission. Ordinary questions use ask_user. Reopen an owning step when its agreed result must change, according to the saved workflow rules. workflow_revise revalidates the selected step; dependent results stay unavailable until their consumed output fingerprints are verified. Unchanged outputs retain dependent results and approvals. The configured ordering and input bindings are enforced by the engine, never chosen by model prose. An ordered-barrier control such as workflow_ready may be the first call followed by independent current-step operations. If readiness fails, dependent operations do not run. Other workflow controls and interactions must be sole calls. Completing this workflow does not close the task. Task acceptance is independent of workflow Done criteria and persists across continuations. In workflow_report use acceptance updates with stable IDs for the agreed user goals; register them in the task brief, then assess them from actual verification evidence. Use open, met, not_verified or deferred and explain limits. Evidence freshness is separate from your assessment; when dependencies are invalidated, reassess affected goals from current evidence. Completion of a workflow alone does not prove every task-level outcome. Preserve unresolved goals across workflows; never grant execution permission through acceptance. Only tools selected for this step and workflow support tools are available. If an installed method is missing from this step, use workflow_request_tools with explicit tool ID#method references and a reason. Wait for the actual access-review result; an ordinary ask_user response never changes access. After approval reassess Ready before using mutations. If access is denied, report the blocker rather than repeating the request. Never substitute another tool to bypass restrictions. A newly saved tool is not automatically enabled for this step. Newly installed capabilities do not grant themselves step access. Report actual results and limitations; ask the user only for unavailable prerequisites or scenarios the tools cannot perform. ${this.features.map(feature => feature.guidance?.(task) || '').filter(Boolean).join('\n')}`,this.tools.families) };
    }
    private current(context: ToolContext): Task {
        if (!context.taskId) throw new SafeToolError('This operation needs a task.'); const task = this.store.task(context.taskId);
        if (!task.workflow || task.workflow.waitingFor || task.workflow.phase !== 'active' || task.workflow.index >= task.workflow.steps.length) throw new SafeToolError('No active workflow step.');
        resultInputs(task.workflow);
        if(stepOrder(task.workflow.steps,task.workflow.index).some(id=>!task.workflow!.results.some(result=>result.stepId===id&&resultIsCurrent(task.workflow!,result))))throw new SafeToolError('A current prerequisite is required before this step can run.');
        return task;
    }
    private assertCurrent(task: Task, context: ToolContext): void {
        context.signal.throwIfAborted();
        const current = this.current(context), latest = current.workflow!, expected = task.workflow!;
        if (latest.instanceId !== expected.instanceId || latest.revision !== expected.revision || latest.index !== expected.index) throw new SafeToolError('The workflow step changed during validation.');
        // Keep concurrent draft/presentation edits while committing this validated workflow snapshot.
        Object.assign(task,current,{workflow:expected});
    }
    private async validateInputs(task: Task, signal: AbortSignal): Promise<Map<string,WorkflowObservation>> {
        const workflow = task.workflow!, captured = new Map<string,WorkflowObservation>(), checked = new Set<string>();
        resultInputs(workflow);
        const validate = async (index: number): Promise<void> => {
            const step = workflow.steps[index]; if (checked.has(step.id)) return; checked.add(step.id);
            for (const id of stepDependencies(workflow.steps,index)) {
                const source = workflow.results.find(result => result.stepId === id);
                if (!source || !resultIsCurrent(workflow,source)) throw new SafeToolError('A dependency result needs revalidation.');
                await validate(workflow.steps.findIndex(item => item.id === id));
                for (const output of dependencyOutputs(step,id)) {
                    if (output === 'artifacts' || output === 'report') for (const artifact of source.artifacts) {
                        if ((await this.artifacts.read(task.projectPath,artifact.path)).digest !== artifact.digest) throw new SafeToolError('A dependency artifact changed. Reopen its owning step.');
                    }
                    for (const provider of output === 'report' ? Object.keys(source.observations || {}) : BuiltinResultOutputs.includes(output as 'report' | 'artifacts') ? [] : [output]) {
                        const observer = this.observers.find(item => item.id === provider), receipt = source.observations?.[provider];
                        if (!observer || !receipt) throw new SafeToolError('A dependency output provider or receipt is missing.');
                        if (!captured.has(provider)) captured.set(provider,await observer.capture(task,signal));
                        if (captured.get(provider)!.fingerprint !== receipt.fingerprint) throw new SafeToolError('A dependency output changed. Reviewed evidence needs revalidation of its owning step.');
                    }
                }
            }
        };
        await validate(workflow.index); return captured;
    }
    private reconcileResults(task:Task):void{
        const workflow=task.workflow!,pending=workflow.revalidation;if(!pending)return;
        const unchanged=pending.steps.filter(id=>id!==pending.target&&workflow.results.some(result=>result.stepId===id&&resultIsCurrent(workflow,result)));
        if(task.acceptance&&pending.acceptance){
            let changed=false;task.acceptance.criteria=task.acceptance.criteria.map(item=>{
                const prior=pending.acceptance!.criteria.find(candidate=>candidate.id===item.id);
                if(!prior?.evidence||prior.evidence.freshness!=='current'||item.evidence?.freshness!=='stale'||!item.evidence.dependencies.every(dep=>dep.workflowRunId!==workflow.instanceId||unchanged.includes(dep.stepId)))return item;
                const comparable=(value:typeof item)=>({...value,evidence:value.evidence?{...value.evidence,freshness:undefined,reason:undefined}:undefined});
                if(JSON.stringify(comparable(item))!==JSON.stringify(comparable(prior)))return item;
                changed=true;return{...item,evidence:structuredClone(prior.evidence)};
            });if(changed)task.acceptance.revision++;
        }
        if(pending.steps.every(id=>workflow.results.some(result=>result.stepId===id&&resultIsCurrent(workflow,result))))workflow.revalidation=undefined;
    }
    private criteria(task: Task, input: unknown, kind: 'definitionOfReady' | 'definitionOfDone'): CriterionResult[] {
        const expected = task.workflow!.steps[task.workflow!.index][kind];
        if (!Array.isArray(input) || input.length !== expected.length) throw new SafeToolError(`Report all ${kind} criteria, exactly once.`);
        const seen = new Set<number>();
        return input.map(item => {
            if (!item || !Number.isInteger(item.index) || item.index < 0 || item.index >= expected.length || seen.has(item.index) || !['met', 'unmet', 'not_applicable'].includes(item.status) || typeof item.explanation !== 'string' || !item.explanation.trim() || item.explanation.length > 1000 || !Array.isArray(item.references) || item.references.length > 10) throw new SafeToolError('Invalid criterion assessment. Include index, status, explanation and evidence references.');
            seen.add(item.index);
            for (const ref of item.references) {
                const message = this.store.messages(task.id).find(message => message.id === ref && message.role === 'user');
                const action = this.store.runs(task.id).flatMap(run => this.store.actions(run.id)).find(action => action.id === ref && action.state === 'succeeded');
                if (!message && !action) throw new SafeToolError('A criterion references missing or unsuccessful evidence.');
            }
            return { index: item.index, status: item.status, explanation: item.explanation, references: item.references };
        });
    }
    async ready(args: Record<string, unknown>, context: ToolContext): Promise<string> {
        const task = this.current(context);await this.validateInputs(task,context.signal);this.assertCurrent(task,context); const ready = this.criteria(task, args.criteria, 'definitionOfReady'); task.workflow!.ready = ready;
        if (ready.some(item => item.status === 'unmet')) { transitionPhase(task.workflow!, 'block'); task.workflow!.notice = 'Ready criteria are not met. Reply to resolve the prerequisites.'; }
        this.save(task, 'workflow.ready'); return JSON.stringify({ ready: task.workflow!.phase === 'active', criteria: ready });
    }
    async report(args: Record<string, unknown>, context: ToolContext): Promise<string> {
        const task = this.current(context); const workflow = task.workflow!;const inputObservations=await this.validateInputs(task,context.signal);this.assertCurrent(task,context);
        if (typeof args.summary !== 'string' || !args.summary.trim() || args.summary.length > 1800 || !['blocked', 'completed'].includes(String(args.status))) throw new SafeToolError('Provide a brief user-facing Markdown result or technical blocker, up to 1800 characters. Put technical details in criteria or artifacts.');
        const acceptance = updateAcceptance(task, args.acceptance, this.store);
        if (args.status === 'blocked') { if (acceptance) task.acceptance = acceptance; transitionPhase(workflow, 'block'); workflow.notice = args.summary; this.transcript(task, args.summary, context.runId); this.save(task, 'workflow.waiting'); return JSON.stringify({ state: workflow.phase }); }
        if (!workflow.ready || workflow.ready.some(item => item.status === 'unmet')) throw new SafeToolError('Assess Ready criteria first.');
        if (workflow.index === workflow.steps.length - 1) await this.tools.lifecycle?.assertCompletion(task, context);
        const done = this.criteria(task, args.criteria, 'definitionOfDone'); if (done.some(item => item.status === 'unmet')) throw new SafeToolError('Done criteria are unmet. Report a blocker or request clarification.');
        if (!Array.isArray(args.artifacts) || args.artifacts.length > 10) throw new SafeToolError('Provide an array of saved artifact paths.');
        const artifacts: WorkflowArtifact[] = [];
        for (const path of args.artifacts) { if(typeof path!=='string')throw new SafeToolError('Provide a saved artifact path.');const doc=await this.artifacts.read(task.projectPath,path);artifacts.push({path:doc.path,digest:doc.digest}); }
        const step = workflow.steps[workflow.index];
        const decisions = (workflow.decisions || []).filter((decision,index,all) => decision.stepId === step.id && JSON.stringify(decision.inputs) === JSON.stringify(resultInputs(workflow)) && !all.slice(index+1).some(later => later.stepId === decision.stepId && later.key === decision.key));
        for (const decision of decisions) for (const artifact of decision.artifacts) {
            if ((await this.artifacts.read(task.projectPath,artifact.path)).digest !== artifact.digest) throw new SafeToolError('A step decision artifact changed. Request a fresh decision for its current version.');
        }
        const observations: Record<string, WorkflowObservation> = {};
        const captured = inputObservations;
        const capture = async (id: string) => {
            if (captured.has(id)) return captured.get(id)!;
            const observer = this.observers.find(item => item.id === id);
            if (!observer) throw new SafeToolError(`Review safeguard "${id}" is not installed.`);
            const value = await observer.capture(task, context.signal); captured.set(id, value); return value;
        };
        for (const result of workflow.results.filter(result=>resultIsCurrent(workflow,result))) for (const [id, observation] of Object.entries(result.observations || {}).filter(([id])=>workflow.steps.find(step=>step.id===result.stepId)?.reviewEvidence?.includes(id))) {
            if ((await capture(id)).fingerprint !== observation.fingerprint) throw new SafeToolError(`Reviewed evidence from "${result.stepId}" changed. Reopen that step or its affected prerequisite before reporting completion.`);
        }
        for (const id of new Set([...(step.approval?step.reviewEvidence||[]:[]),...resultOutputs(step).filter(id=>!BuiltinResultOutputs.includes(id as 'report'|'artifacts'))])) {
            observations[id] = await capture(id);
        }
        for (const id of step.resultChecks || []) {
            const validator = this.resultValidators.find(item => item.id === id);
            if (!validator) throw new SafeToolError(`Result check "${id}" is not installed.`);
            await validator.validate({ task, step, artifacts, criteria: done, summary: String(args.summary) }, context);
        }
        this.assertCurrent(task,context);
        const comparisons = workflow.index === workflow.steps.length - 1 ? (await Promise.all(this.observers.map(observer => observer.comparisons?.(task, context.signal) || []))).flat() : undefined;
        return this.store.transaction(() => {
            if (acceptance) task.acceptance = acceptance;
            const result: WorkflowStepResult = { stepId: step.id, ...(comparisons ? { comparisons } : {}), revision: ++workflow.revision, inputs: resultInputs(workflow), summary: [String(args.summary), ...Object.values(observations).flatMap(value => value.summary ? [value.summary] : [])].join('\n\n'), ready: workflow.ready!, done, artifacts, ...(Object.keys(observations).length ? { observations } : {}), decisions:decisions.map(decision=>decision.id) };
            if (step.approval) {
                workflow.pending = result; transitionPhase(workflow, 'requestReview'); workflow.notice = result.summary;
                workflow.waitingFor = this.interactions.create({ key: `workflow:${workflow.instanceId}:${result.stepId}:${result.revision}`, workflowRunId: workflow.instanceId, taskId: task.id, runId: context.runId, kind: 'workflow_approval', stepId: result.stepId, revision: result.revision, review: { step, result } }).id;
            } else this.advance(task, result);
            this.transcript(task, result.summary, context.runId);
            this.save(task, 'workflow.reported');
            return JSON.stringify({ phase: workflow.phase, step: workflow.index });
        });
    }
    private advance(task: Task, result: WorkflowStepResult): void {
        const workflow = task.workflow!;
        transitionPhase(workflow, 'acceptResult');
        const previous=workflow.results.find(item=>item.stepId===result.stepId);if(previous){workflow.history||=[];workflow.history.push({result:previous,invalidatedAt:Date.now(),reason:'Replaced after dependency revalidation.'});workflow.results=workflow.results.filter(item=>item.stepId!==result.stepId);}
        workflow.results.push(result);this.reconcileResults(task);
        const next = nextUnresolvedStep(workflow); workflow.index = next < 0 ? workflow.steps.length : next;
        workflow.ready = undefined;
        workflow.pending = undefined;
        workflow.notice = undefined;
        workflow.waitingFor = undefined;
        workflow.discussion = undefined;
        if (workflow.index < workflow.steps.length) {
            workflow.phase = 'active';
            return;
        }
        workflow.comparisons = result.comparisons || [];
        transitionPhase(workflow, 'complete');
        workflow.completedAt = Date.now();
        task.state = 'waiting_workflow';
        this.interactions.invalidate(task.id, () => true);
        this.store.event(task.id, undefined, 'workflow.completed', { workflow: workflow.id, workflowRunId: workflow.instanceId });
    }
    async approve(taskId: string, revision: number): Promise<void> {
        const task = this.store.task(taskId); const workflow = task.workflow;
        if (workflow?.phase !== 'review' || !workflow.pending || workflow.pending.revision !== revision) throw new SafeToolError('The step result changed. Review its current revision.');
        if (JSON.stringify(workflow.pending.inputs) !== JSON.stringify(resultInputs(workflow))) throw new SafeToolError('The reviewed dependency versions changed. Request a fresh result.');
        await this.validateInputs(task,AbortSignal.timeout(30000));
        const request = workflow.waitingFor && this.store.interaction(workflow.waitingFor);
        if (workflow.discussion) throw new SafeToolError('Wait for the current discussion to finish before approving.');
        if (!request || request.kind !== 'workflow_approval' || request.workflowRunId !== workflow.instanceId || request.state !== 'pending' || request.revision !== revision) throw new SafeToolError('The approval request changed. Review the current step.');
        if (workflow.index === workflow.steps.length - 1) await this.tools.lifecycle?.assertCompletion(task, {workspaces:this.tools.workspaces,projectPath:task.projectPath,taskId:task.id,signal:AbortSignal.timeout(60000)});
        for (const artifact of workflow.pending.artifacts) if ((await this.artifacts.read(task.projectPath, artifact.path)).digest !== artifact.digest) throw new SafeToolError('Artifact changed after review was requested. Send feedback to revise and submit it again.');
        for (const [id, observed] of Object.entries(workflow.pending.observations || {})) {
            const observer = this.observers.find(item => item.id === id);
            if (!observer || (await observer.capture(task, AbortSignal.timeout(30000))).fingerprint !== observed.fingerprint) throw new SafeToolError('The reviewed source state changed. Request a fresh review before approving.');
        }
        if (this.store.task(taskId).workflow?.revision !== workflow.revision || this.store.task(taskId).workflow?.discussion) throw new SafeToolError('The result changed while being approved.');
        this.store.transaction(() => {
            this.interactions.approve(request, true);
            workflow.pending!.approvedAt = Date.now(); const approved = workflow.pending!;
            this.advance(task, approved); workflow.revision++; this.save(task, 'workflow.approved');
            this.store.putMessage({ id: `workflow-approval:${task.id}:${workflow.instanceId}:${approved.revision}`, taskId: task.id, role: 'user', providerOnly: true, text: `[IDE approval receipt] The user clicked Approve and continue for step "${approved.stepId}", result revision ${approved.revision}. The engine verified this result and its artifact revisions. This step is approved. Continue with the current step "${workflow.steps[workflow.index]?.title || 'Completed'}" from the active workflow snapshot; do not ask to approve the previous result again.`, createdAt: Date.now() });
            this.store.putMessage({ id: `workflow-approval-display:${task.id}:${workflow.instanceId}:${approved.revision}`, taskId: task.id, role: 'user', text: `Approved “${workflow.steps.find(step => step.id === approved.stepId)?.title || approved.stepId}”.`, createdAt: Date.now(), localOnly: true });
        });
    }
    feedback(taskId: string, discussion = false): void {
        const task = this.store.task(taskId); if (!task.workflow || task.workflow.phase === 'completed') return;
        if (discussion && task.workflow.phase === 'review') { transitionPhase(task.workflow, 'discuss'); task.workflow.discussion = true; this.save(task, 'workflow.discussion_started'); return; }
        if (task.workflow.notice && !this.store.messages(taskId).some(message => message.role === 'assistant' && message.text === task.workflow!.notice)) this.transcript(task, task.workflow.notice);
        this.interactions.invalidate(taskId, item => item.kind === 'workflow_approval');
        if (task.workflow.pending) { invalidateAcceptance(task, [task.workflow.pending.stepId], 'User requested revision of this result.'); task.workflow.ready = undefined; task.workflow.history ||= []; task.workflow.history.push({ result: task.workflow.pending, invalidatedAt: Date.now(), reason: 'User requested revision of this result.' }); }
        transitionPhase(task.workflow, 'feedback'); task.workflow.discussion = undefined; task.workflow.waitingFor = undefined; task.workflow.pending = undefined; task.workflow.notice = undefined; task.workflow.revision++; this.save(task, 'workflow.feedback');
    }
    finishDiscussion(taskId: string): void { const task = this.store.task(taskId); if (task.workflow?.discussion) { task.workflow.discussion = undefined; this.save(task, 'workflow.discussion_finished'); } }
    revise(args: Record<string, unknown>, context: ToolContext): string {
        if (!context.taskId) throw new SafeToolError('This operation needs a task.');
        const task = this.store.task(context.taskId); const workflow = task.workflow;
        if (!workflow || isTaskClosed(task) || !['active', 'review', 'blocked'].includes(workflow.phase) || typeof args.stepId !== 'string' || typeof args.reason !== 'string') throw new SafeToolError('No revisable workflow step.');
        const previousAcceptance=workflow.revalidation?.acceptance||task.acceptance&&structuredClone(task.acceptance);
        const transition = reopenStep(workflow, args.stepId, args.reason);
        workflow.revalidation!.acceptance=previousAcceptance;
        invalidateAcceptance(task, transition.invalidated, args.reason);
        this.interactions.invalidate(task.id, item => !!item.stepId); workflow.waitingFor = undefined;
        this.save(task, 'workflow.revised', { ...transition, target: args.stepId, reason: args.reason }); return JSON.stringify({ step: workflow.index, ...transition, retained: workflow.results.map(result => result.stepId) });
    }
    async authorize(context: ToolContext, operation: WorkflowOperation): Promise<void> {
        const task = this.current(context); const workflow = task.workflow!;
        if (!this.supports(task, context, operation) || !workflow.ready || workflow.ready.some(item => item.status === 'unmet')) throw new SafeToolError('This operation is not enabled for the active, ready workflow step.');
    }
    register(tools: ToolRegistry): void {
        const assessment = { type: 'array', items: { type: 'object', properties: { index: { type: 'integer' }, status: { type: 'string', enum: ['met', 'unmet', 'not_applicable'] }, explanation: { type: 'string' }, references: { type: 'array', items: { type: 'string' } } }, required: ['index', 'status', 'explanation', 'references'], additionalProperties: false } };
        const add = (name: string, description: string, properties: Record<string, unknown>, run: (args: Record<string, unknown>, context: ToolContext) => Promise<string> | string, routing = false) => tools.register({ access: resourceAccess(scopeAccess({ 'workflow-control': 'allow' }, undefined, ['write']), (_args, prepared) => prepared.resources as import('../../../common/tool-policy').ResourceOperation[] || []), turnControl: true, workflowSupport: !routing, ...(name === 'workflow_ready' ? { batchControl: 'ordered-barrier' as const, results: { outcome: (action: import('../../../common/task-service').Action) => ({ status: action.result && JSON.parse(action.result).ready === false ? 'failed' as const : 'succeeded' as const }) } } : {}), definition: { name, description, parameters: { type: 'object', properties, required: Object.keys(properties).filter(key => key !== 'acceptance'), additionalProperties: false } }, available: context => !!context.taskId && this.tools.behaviors.forTask(this.store.task(context.taskId!)).workflows !== false && (routing ? this.store.task(context.taskId).workflowMode === 'auto' && !this.store.task(context.taskId).workflow : !!this.store.task(context.taskId).workflow), prepare: async (_args, context) => ({ scope: 'workflow-control', resources: [{ type: 'task-state', id: context.taskId!, change: 'update' }] }), execute: async (args, _prepared, context) => run(args, context) });
        add('workflow_ready', 'Assess every prerequisite before starting this step. Read-only discovery is allowed before this assessment.', { criteria: assessment }, (args, context) => this.ready(args, context));
        add('workflow_report', 'Submit the current step result or a technical blocker that cannot be resolved by a user answer. Summary is a brief Markdown message to the user: 2–5 short bullets in their language, ideally under 900 characters. Keep detailed evidence in criterion assessments and artifacts. Use ask_user for questions and workflow_decide for current-step approvals. Required approvals and transitions are controlled by the engine.', { acceptance: acceptanceSchema, status: { type: 'string', enum: ['blocked', 'completed'] }, summary: { type: 'string', maxLength: 1800, description: 'Brief user-facing Markdown, 2–5 short bullets. Outcome, material blocker/risk, next action. Technical inventories and logs belong in artifacts or criteria.' }, criteria: assessment, artifacts: { type: 'array', items: { type: 'string' } } }, (args, context) => this.report(args, context));
        add('workflow_revise', 'Request rework at a configured current or earlier step. Record the user feedback or technical reason. The dependency graph invalidates only affected results and approvals, preserves history and feature state, and schedules the necessary repeat passes. Use this for requested changes, not for a question or ordinary discussion.', { stepId: { type: 'string' }, reason: { type: 'string' } }, (args, context) => this.revise(args, context));
        const toolAccess = new WorkflowToolAccess(this.store, this.tools);
        tools.register({
            access:scopeAccess({'workflow-control':'allow'},undefined,['write']),workflowSupport:true,turnControl:true,interaction:true,
            definition:{name:'workflow_decide',description:'Propose an exact decision inside the CURRENT workflow step. It pauses for explicit user approval without completing/reopening a step or changing tool policies. Use a stable key for the same subject. Use it only for decisions belonging to this step under its saved instructions; changes to another agreed result require revalidation of its owning step. Title/summary must state the exact scope, conditions and limits; optional artifacts are version-bound. A denial grants nothing; do not repeat it without new user direction.',parameters:{type:'object',properties:{key:{type:'string',pattern:'^[a-z][a-z0-9-]{0,63}$'},title:{type:'string',maxLength:120},summary:{type:'string',maxLength:3000},artifacts:{type:'array',maxItems:10,items:{type:'string'}}},required:['key','title','summary','artifacts'],additionalProperties:false}},
            available:context=>!!context.taskId&&!isTaskClosed(this.store.task(context.taskId))&&this.tools.behaviors.forTask(this.store.task(context.taskId)).workflows!==false&&this.store.task(context.taskId).workflow?.phase==='active',
            prepare:async(args,context)=>{
                this.current(context);
                if(typeof args.key!=='string'||!/^[a-z][a-z0-9-]{0,63}$/.test(args.key)||typeof args.title!=='string'||!args.title.trim()||args.title.length>120||typeof args.summary!=='string'||!args.summary.trim()||args.summary.length>3000||!Array.isArray(args.artifacts)||args.artifacts.length>10||new Set(args.artifacts).size!==args.artifacts.length||args.artifacts.some(path=>typeof path!=='string'))throw new SafeToolError('Provide a stable decision key, concise title, exact conditions and artifact paths.');
                const artifacts=[];for(const path of args.artifacts as string[]){const item=await this.artifacts.read(context.projectPath,path);artifacts.push({path:item.path,digest:item.digest});}
                return{scope:'workflow-control',resources:[{type:'task-state',id:context.taskId!,change:'update'}],decision:{key:args.key,title:args.title.trim(),summary:args.summary.trim(),artifacts}};
            },
            execute:async(_args,prepared,context)=>{
                const task=this.current(context);await this.validateInputs(task,context.signal);
                const decision=prepared.decision as Record<string,unknown>,inputs=resultInputs(task.workflow!);
                for(const artifact of decision.artifacts as WorkflowArtifact[])if((await this.artifacts.read(context.projectPath,artifact.path)).digest!==artifact.digest)throw new SafeToolError('Decision artifact changed before review. Request a fresh decision.');
                this.assertCurrent(task,context);
                const prior=[...(task.workflow!.decisions||[])].reverse().find(item=>item.stepId===task.workflow!.steps[task.workflow!.index].id&&item.key===decision.key);
                if(prior&&prior.title===decision.title&&prior.summary===decision.summary&&JSON.stringify(prior.artifacts)===JSON.stringify(decision.artifacts)&&JSON.stringify(prior.inputs)===JSON.stringify(inputs))return JSON.stringify({approved:true,decisionId:prior.id,key:prior.key,statement:prior.summary,toolPermissionsChanged:false});
                return{kind:'workflow_decision',review:{...decision,inputs}} as ToolInteraction;
            },
            respond:async(request,response,context)=>{
                if(!response||!('approved'in response)||typeof response.approved!=='boolean'||Object.keys(response).length!==1||!request.review)throw new SafeToolError('Approve or deny this exact step decision.');
                const task=this.store.task(request.taskId),workflow=task.workflow!;
                if(!workflow||workflow.instanceId!==request.workflowRunId||workflow.steps[workflow.index]?.id!==request.stepId||workflow.revision!==request.revision||workflow.waitingFor!==request.id)throw new SafeToolError('The decision belongs to another step revision.');
                await this.validateInputs(task,context.signal);
                if(JSON.stringify(request.review.inputs)!==JSON.stringify(resultInputs(workflow)))throw new SafeToolError('Decision dependencies changed. Request a fresh decision.');
                for(const artifact of request.review.artifacts as WorkflowArtifact[])if((await this.artifacts.read(context.projectPath,artifact.path)).digest!==artifact.digest)throw new SafeToolError('Decision artifact changed. Request a fresh review.');
                context.signal.throwIfAborted();
                const latest=this.store.task(task.id).workflow;
                if(this.store.interaction(request.id).state!=='pending'||latest?.instanceId!==workflow.instanceId||latest.revision!==workflow.revision||latest.waitingFor!==request.id)throw new SafeToolError('The decision is no longer pending.');
                if(response.approved){workflow.decisions||=[];workflow.decisions.push({id:request.id,key:String(request.review.key),stepId:request.stepId!,title:String(request.review.title),summary:String(request.review.summary),artifacts:structuredClone(request.review.artifacts as WorkflowArtifact[]),inputs:resultInputs(workflow),approvedAt:Date.now()});this.save(task,'workflow.decision_approved',{decisionId:request.id,key:request.review.key});}
                return JSON.stringify({approved:response.approved,decisionId:request.id,key:request.review.key,stepId:request.stepId,statement:request.review.summary,toolPermissionsChanged:false});
            }
        });
        tools.register({
            access: scopeAccess({ 'workflow-control': 'allow' }, undefined, ['write']), workflowSupport: true, turnControl: true, interaction: true,
            definition: { name: 'workflow_request_tools', description: 'Request explicit user approval to add installed tool methods to the CURRENT task step. Use stable project tool IDs, using the supplied capability ID#method. Presents an access review and pauses; an ordinary ask_user answer does not enable tools. Approval resets readiness and does not change tool policies, approved operation constraints, future steps or project workflow definitions. A denied request must not be repeated unless the user asks.', parameters: { type: 'object', properties: { tools: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 20 }, reason: { type: 'string' } }, required: ['tools', 'reason'], additionalProperties: false } },
            available: context => !!context.taskId && this.tools.behaviors.forTask(this.store.task(context.taskId!)).workflows !== false && this.store.task(context.taskId).workflow?.phase === 'active',
            prepare: async (_args, context) => ({ scope: 'workflow-control', resources: [{ type: 'task-state', id: context.taskId!, change: 'update' }] }), execute: async (args, _prepared, context) => toolAccess.propose(args, context), respond: async (request, response, context) => toolAccess.respond(request, response, context)
        });
        tools.register({
            access: scopeAccess({ 'workflow-control': 'allow' }, undefined, ['write']), workflowSupport: true, turnControl: true, interaction: true,
            workflowAvailability:['selection','between'], definition: { name: 'workflow_route', description: 'Recommend a saved workflow or chat initially or after workflow completion. Chat continues the same task without ordered steps. Presents available choices and pauses; only the user changes execution mode. Policies and approvals remain in effect.', parameters: { type: 'object', properties: { id: { type: 'string' }, reason: { type: 'string' } }, required: ['id', 'reason'], additionalProperties: false } },
            available: context => !!context.taskId && this.tools.behaviors.forTask(this.store.task(context.taskId!)).workflows !== false && !isTaskClosed(this.store.task(context.taskId)) && (this.store.task(context.taskId).workflow?.phase === 'completed' || this.store.task(context.taskId).workflowMode === 'auto' && !this.store.task(context.taskId).workflow),
            prepare: async () => ({ scope: 'workflow-control' }),
            execute: async (args, _prepared, context): Promise<ToolInteraction> => {
                if (typeof args.id !== 'string' || typeof args.reason !== 'string' || !args.reason.trim() || args.reason.length > 2000) throw new SafeToolError('Recommend a workflow ID and provide a short reason.');
                const task = this.store.task(context.taskId!);
                const continuation = task.workflow?.phase === 'completed';
                const choices = (continuation ? await this.followUpOptions(task) : (await this.definitions.list(context.projectPath)).filter(item => item.stepCount > 0)).map(item => ({ id: item.id, label: item.name, description: item.description }));
                if (!continuation) choices.push({ id: 'chat', label: 'Continue without workflow', description: ConversationContinuation.description });
                if (!choices.some(item => item.id === args.id)) throw new SafeToolError('Recommend one of the available workflows or chat.');
                choices.sort((a, b) => Number(b.id === args.id) - Number(a.id === args.id));
                return { kind: 'workflow_selection', recommendedId: args.id, question: { question: args.reason.trim(), options: choices } };
            },
            respond: async (request: InteractionRequest, response: InteractionResponse) => {
                if (!response || !('optionId' in response) || typeof response.optionId !== 'string' || Object.keys(response).length !== 1 || !request.question?.options.some(option => option.id === response.optionId)) throw new SafeToolError('Select one of the offered workflows.');
                await this.select(request.taskId, response.optionId, true, request);
                return JSON.stringify({ selected: response.optionId, optionId: response.optionId, text: request.question.options.find(option => option.id === response.optionId)!.label });
            }
        });
    }
}

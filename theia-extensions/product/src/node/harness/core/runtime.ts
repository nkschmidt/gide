import { capabilityReferences } from './tool-references';
import { TaskLaunch, relatedTaskInstructions, relatedTaskPrompt } from './task-management';
import { ConversationContinuation } from '../../../common/task-continuation';
import { observeLocalInference } from './local-inference';
import { TaskLifecycleFailure } from './task-lifecycle';
import { ActionJournal } from './action-journal';
import { attemptInstructions } from './attempt-context';
import { currentEnvironment, withoutEnvironment } from './execution-context';
import { runToolEnvironment } from './tool-environments';
import { ScopedExecutionApprovals } from './execution-approvals';
import { TaskCompletionPolicy, ResultCompletionPolicy } from './task-completion';
import { performance } from 'perf_hooks';
import { MemoryModelProgress, ModelProgressStore } from './model-progress';
import { responseGuidance } from './model-response-policy';
import { TaskTiming } from './performance';
import { BoundedToolScheduler, ToolScheduler } from './tool-scheduler';
import { evaluateToolPolicy } from './policy-constraints';
import { ProgressRunPolicy, RunProgressPolicy, TaskStalled } from './run-progress';
import { captureToolProgress, taskProgressCheckpoint } from './tool-progress';
import { ToolMiddlewarePipeline } from './tool-middleware';
import { ToolExecutions, MemoryExecutionStorage, ToolExecutionLifecycle } from './tool-executions';
import { ModelConnectionError } from '../../../common/model-connection';
import { ModelProviderSource } from './model-providers';
import { workflowInputOverview } from './workflow-input';
import { WorkflowToolScope } from './workflow-tool-scope';
import { isTaskClosed, acceptanceUnresolved } from '../../../common/task-service';
import { randomUUID, createHash } from 'crypto';
import { Action, Run, Task, TaskSnapshot, MessageOrigin } from '../../../common/task-service';
import { HarnessStore, ModelProtocolError, OutputFilter, Policy, ProjectContextSource, ToolContext, ToolRegistry } from './contracts';
import { ContextBuilder, renderModelInstructions } from './context';
import { presentAction } from './tool-results';

import { WorkflowEngine } from './workflow-engine';
import { InteractionRequest, InteractionResponse, QuestionAnswer } from '../../../common/interaction';
import { InteractionManager, questionAnswer } from './interactions';
import { SafeToolError } from './tool-errors';
import { TaskContextManager, ModelTaskSummarizer } from './task-context';
import { analyzeToolAction } from './tool-access';
import { isReadOnly } from './command-analysis';

const active = (run: Run) => run.state === 'running' || run.state === 'awaiting_approval';
export class TaskRuntime {
    private readonly executionApprovals = new ScopedExecutionApprovals();
    private stopping=false;
    private readonly ownerId = randomUUID();
    private readonly ownerHeartbeat: ReturnType<typeof setInterval>;
    private readonly executions: ToolExecutionLifecycle;
    private readonly middleware: ToolMiddlewarePipeline;
    private readonly running = new Map<string, Promise<void>>();
    private readonly controllers = new Map<string, AbortController>();
    private readonly context: ContextBuilder;
    private readonly interactions: InteractionManager;
    private readonly taskContext: TaskContextManager;
    constructor(private readonly store: HarnessStore, private readonly models: ModelProviderSource, private readonly tools: ToolRegistry, private readonly policy: Policy, private readonly filter: OutputFilter, projectContext?: ProjectContextSource, private readonly workflows?: WorkflowEngine, taskContext?: TaskContextManager, private readonly runProgress: RunProgressPolicy = new ProgressRunPolicy(), private readonly scheduler: ToolScheduler = new BoundedToolScheduler(), private readonly progress: ModelProgressStore = new MemoryModelProgress(), private readonly completionPolicy: TaskCompletionPolicy = new ResultCompletionPolicy()) {
        this.middleware = new ToolMiddlewarePipeline(tools.middleware);
        this.executions = tools.executions || new ToolExecutions(new MemoryExecutionStorage());
        this.context = new ContextBuilder(projectContext, task => task.workflow?.input ? workflowInputOverview(store, task, source => workflows?.baselineContext(source) || []) : undefined, (project,task)=>tools.guidance?.(project,task)||''); this.interactions = new InteractionManager(store); this.taskContext = taskContext || new TaskContextManager(store, new ModelTaskSummarizer(models)); store.lease(`runtime:${this.ownerId}`,this.ownerId,Date.now(),Date.now()+30000); store.recover();
        this.ownerHeartbeat=setInterval(()=>store.lease(`runtime:${this.ownerId}`,this.ownerId,Date.now(),Date.now()+30000),10000);this.ownerHeartbeat.unref();
    }
    list(projectPath: string): Task[] { return this.store.tasks(projectPath).filter(task => this.tools.behaviors.forTask(task).visibility === 'user'); }
    private taskDraft(projectPath: string): Task {
        return { providerId: this.models.forProject(projectPath).id, id: randomUUID(), projectPath, title: 'New task', draft: '', state: 'idle', ...(this.workflows ? { workflowMode: 'auto' as const } : {}), createdAt: Date.now(), updatedAt: Date.now() };
    }
    create(projectPath: string, intent?:import('../../../common/task-service').TaskIntent, requestId?:string): Task {
        if(this.stopping)throw new Error('The task runtime is stopping.');
        if(requestId!==undefined){if(!/^[a-zA-Z0-9_-]{1,100}$/.test(requestId))throw new Error('Invalid task creation request.');const existing=this.store.tasks(projectPath).find(item=>item.creationRequestId===requestId);if(existing)return existing;}
        const task = this.taskDraft(projectPath); if(requestId)task.creationRequestId=requestId;
        if(intent)Object.assign(task,this.tools.intents.resolve(intent));
        this.store.transaction(() => { this.store.putTask(task); this.store.event(task.id, undefined, 'task.created'); }); return task;
    }
    /** Idempotent task launch; durable configuration precedes the normal message/run pipeline. */
    async launch(input: TaskLaunch): Promise<Task> {
        const prompt = relatedTaskPrompt(input);
        if (this.stopping) throw new Error('The task runtime is stopping.');
        const task = this.store.transaction(() => {
            const existing = this.store.tasks(input.projectPath).find(task => task.creationRequestId === input.requestId);
            if (existing) {
                if (existing.launch?.digest !== input.signature) throw new Error('Task launch key identifies a different request.');
                return existing;
            }
            const created = this.create(input.projectPath, undefined, input.requestId);
            created.title = input.title; created.titleMode = 'fixed'; created.origin = structuredClone(input.origin);
            created.workflowMode = input.workflow ? 'selected' : 'chat';
            if (input.workflow) { if (!this.workflows) throw new Error('Workflow engine is unavailable.'); created.workflow = this.workflows.snapshot(input.workflow); }
            created.launch = { executionId: created.executionId!, digest: input.signature };
            created.draft = prompt;
            this.store.putTask(created); this.store.event(created.id, undefined, 'task.linked', { sourceTaskId: input.origin.taskId, sourceExecutionId: input.origin.executionId });
            this.store.event(input.origin.taskId, undefined, 'task.related_created', { taskId: created.id });
            return created;
        });
        const sent = this.store.messageRecords(task.id, task.launch!.executionId).some(message => message.id === `user:${task.id}:${input.requestId}`);
        if (!sent && task.state === 'idle' && task.draft === prompt && task.executionId === task.launch!.executionId && !isTaskClosed(task)) this.send(task.id, prompt, input.requestId);
        return this.store.task(task.id);
    }
    /** Open another conversation on the same identity without sending a model request. */
    beginConversation(taskId: string, intent: import('../../../common/task-service').TaskIntent, requestKey: string): Task {
        if (this.stopping) throw new Error('The task runtime is stopping.');
        if (!/^[\w:-]{1,160}$/.test(requestKey)) throw new Error('Provide a valid conversation request key.');
        const resolved = this.tools.intents.resolve(intent);
        const task = this.store.task(taskId);
        const prior = this.store.executionForRequest(taskId, requestKey);
        if (prior) {
            if (prior.id !== task.executionId || JSON.stringify(prior.context.intent) !== JSON.stringify(resolved.intent)) throw new Error('Conversation request is no longer current.');
            return task;
        }
        if (this.controllers.has(task.id)) throw new Error('The previous execution is still running.');
        this.tools.lifecycle?.assertSettled(task);
        this.store.beginExecution(taskId, { providerId: this.models.forProject(task.projectPath).id, intent: resolved.intent, workflowMode: resolved.workflowMode, state: 'idle', draft: '', updatedAt: Date.now(), completion: 'manual' }, { ownerId: this.ownerId, requestKey, trigger: 'manual' });
        this.store.event(taskId, undefined, 'conversation.opened');
        return this.store.task(taskId);
    }
    private assertIntentAction(task: Task, operation: import('../../../common/tool-policy').OperationAnalysis): void {
        this.tools.intents.assertAction(task, operation, () => this.store.runs(task.id).flatMap(run => this.store.actionRecords(run.id)));
    }
    async startExecution(input: import('./contracts').TaskStartRequest): Promise<import('../../../common/task-service').TaskExecution> {
        if(this.stopping)throw new Error('The task runtime is stopping.');
        const task=this.store.task(input.taskId);if(task.projectPath!==input.projectPath)throw new Error('Execution project does not match the task.');
        const prior=this.store.executionForRequest(task.id,input.requestKey);if(prior)return prior;
        if(this.controllers.has(task.id))throw new Error('The previous execution is still running.');
        this.tools.lifecycle?.assertSettled(task);
        const execution=this.store.beginExecution(task.id,{providerId:this.models.forProject(input.projectPath).id,state:'running',draft:'',updatedAt:Date.now(),workflowMode:input.workflowId?'selected':'chat',completion:'on-result',approvalSettings:input.approvalSettings},{ownerId:this.ownerId,requestKey:input.requestKey,trigger:input.trigger,scheduledFor:input.scheduledFor});
        try{if(input.workflowId){if(!this.workflows)throw new Error('Workflow engine is unavailable.');await this.workflows.select(task.id,input.workflowId);}this.send(task.id,input.prompt,execution.id);return execution;}
        catch(error){const current=this.store.task(task.id);current.state='failed';current.updatedAt=Date.now();this.store.putTask(current);throw error;}
    }
    async followUpOptions(taskId: string): Promise<import('../../../common/task-continuation').TaskContinuationOption[]> {
        return this.workflows ? this.workflows.followUpOptions(this.store.task(taskId)) : [];
    }
    async startFollowUp(taskId: string, continuationId: string, requestId: string): Promise<Task> {
        if (!this.workflows || !/^[\w-]{1,100}$/.test(requestId)) throw new Error('Provide a valid workflow continuation request.');
        const previous = () => {
            const task = this.store.task(taskId);
            return [task.workflow, ...task.workflowHistory || []].find(item => item?.input?.requestId === requestId || item?.continuation?.requestId === requestId);
        };
        const reuse = () => { const prior = previous(); if (!prior) return undefined; if ((prior.continuation?.requestId===requestId ? ConversationContinuation.id : prior.id) !== continuationId) throw new Error('This request already selected a different continuation.'); return this.store.task(taskId); };
        const existing = reuse(); if (existing) return existing;
        this.ensureIdle(taskId);
        const source = this.store.task(taskId).workflow?.instanceId;
        const selection=(await this.workflows.followUpOptions(this.store.task(taskId))).find(option=>option.id===continuationId);
        if (selection?.kind==='conversation') return this.store.transaction(()=>{const duplicate=reuse();if(duplicate)return duplicate;this.ensureIdle(taskId);return this.workflows!.continueConversation(taskId,requestId,source!);});
        const view = await this.workflows.followUpDefinition(this.store.task(taskId), continuationId);
        const outcome = this.store.transaction(() => {
            const duplicate = reuse(); if (duplicate) return { task: duplicate };
            this.ensureIdle(taskId);
            const task = this.workflows!.continue(taskId, view, requestId, source!);
            const run = this.newRun(task, 'model');
            this.store.putMessage({ id: `workflow-start:${task.id}:${task.workflow!.instanceId}`, taskId: task.id, runId: run.id, role: 'user', text: `Continue with ${view.name} for this task.`, createdAt: Date.now() });
            return { task, run };
        });
        if (outcome.run) this.schedule(outcome.run);
        return outcome.task;
    }
    complete(taskId: string, acceptanceRevision?: number): void {
        const task = this.store.task(taskId); if (isTaskClosed(task)) return;
        this.ensureIdle(taskId);
        this.tools.lifecycle?.assertSettled(task);
        if (task.workflow && task.workflow.phase !== 'completed') throw new Error('Complete the active workflow before closing the task.');
        if (task.acceptance?.criteria.some(acceptanceUnresolved) && acceptanceRevision !== task.acceptance.revision) throw new Error('Review the remaining acceptance items before closing this task.');
        this.store.transaction(() => {
            task.closedAt = Date.now(); task.updatedAt = task.closedAt; task.state = 'completed'; task.draft = '';
            this.interactions.invalidate(task.id, () => true); this.store.putTask(task);
            this.store.event(task.id, undefined, 'task.closed', { ...(task.acceptance ? { acceptance: task.acceptance, remainingAcknowledged: task.acceptance.criteria.some(acceptanceUnresolved) } : {}) });
        });
    }
    executionHistory(taskId:string,before?:number){if(before!==undefined&&(!Number.isSafeInteger(before)||before<1))throw new Error('Invalid execution history cursor.');const items=this.store.executions(taskId,before).map(({context,...execution})=>({...execution,state:context.state,closedAt:context.closedAt}));return{items,nextBefore:items.length===50&&items[0].number>1?items[0].number:undefined};}
    snapshot(taskId: string, executionId?: string, history?:import('../../../common/task-service').TaskHistoryRequest): TaskSnapshot {
        const runs = this.store.runs(taskId,executionId),page=history?this.store.historyPage(taskId,executionId,history):undefined; const actions = page?.actions||runs.flatMap(run => this.store.actions(run.id));
        const selected = this.models.catalog().find(provider => provider.id === this.store.task(taskId,executionId).providerId);
        const executions=this.store.executions(taskId).map(({context,...execution})=>({...execution,state:context.state,closedAt:context.closedAt}));
        return { ...(page?{history:page.history,pendingInteractionIds:page.pendingInteractionIds,queuedActionIds:page.queuedActionIds}:{}), currentExecutionId: this.store.task(taskId).executionId, execution: executions.find(item=>item.id===(executionId||this.store.task(taskId).executionId)), executions, response: (executionId && executionId!==this.store.task(taskId).executionId ? undefined : this.progress.get(taskId)), localInference:this.store.localInferenceUsage?.(taskId,executionId), timings: this.store.timings?.(taskId,executionId), contextUsage: this.store.contextUsage?.(taskId,executionId), modelUsage: this.store.modelUsage?.(taskId,executionId), providerId: selected?.id, providerName: selected?.name, task: this.store.task(taskId,executionId), messages: (page?.messages||this.store.messageRecords(taskId,executionId)).filter(message => message.role !== 'tool' && !message.providerOnly && !!message.text).map(({ continuation, ...message }) => message), runs, actions: actions.map(action=>this.presentAction(action)), interactions: page?.interactions||this.store.interactions(taskId,executionId), approvals: actions.flatMap(action => this.store.approvals(action.id)), events: this.store.events(taskId,executionId) };
    }
    async setWorkflow(taskId: string, choice: string): Promise<void> { this.ensureIdle(taskId); if (!this.workflows) throw new Error('Workflow engine unavailable.'); await this.workflows.select(taskId, choice); }
    async approveStep(taskId: string, revision: number): Promise<void> {
        this.ensureIdle(taskId); if (!this.workflows) throw new Error('Workflow engine unavailable.');
        const waitingFor = this.store.task(taskId).workflow?.waitingFor;
        const sourceRunId = waitingFor ? this.store.interaction(waitingFor).runId : undefined;
        await this.workflows.approve(taskId, revision);
        if (sourceRunId) {
            const run = this.store.run(sourceRunId);
            if (run.state === 'waiting_review') this.store.transaction(() => this.finish(run, 'completed'));
        }
        if (!isTaskClosed(this.store.task(taskId)) && this.store.task(taskId).workflow?.phase !== 'completed') this.resume(taskId);
    }
    saveDraft(taskId: string, text: string): void {
        if (typeof text !== 'string' || text.length > 32000) throw new Error('Draft is too long.');
        const task = this.openTask(taskId); task.draft = text; this.store.putTask(task);
    }
    private pendingQuestion(taskId: string): InteractionRequest | undefined { return this.store.interactions(taskId).find(item => ['question', 'tool_proposal', 'workflow_selection', 'workflow_tools', 'workflow_decision'].includes(item.kind) && item.state === 'pending'); }
    private openTask(taskId: string): Task {
        if(this.stopping)throw new Error('The task runtime is stopping.');
        const task = this.store.task(taskId);
        if (isTaskClosed(task)) throw new Error('This task is closed. Start a new task to continue.');
        return task;
    }
    private ensureIdle(taskId: string, answering = false): void {
        this.openTask(taskId);
        if (this.controllers.has(taskId) || this.store.runs(taskId).some(active)) throw new Error('This task already has an active run. Stop it or answer its approval request first.');
        if (!answering && this.pendingQuestion(taskId)) throw new Error('Answer the pending question or stop the task first.');
    }
    private newRun(task: Task, kind: Run['kind']): Run {
        const run: Run = { ownerId:this.ownerId, id: randomUUID(), taskId: task.id, state: 'running', kind, ...(task.workflow ? { workflowRunId: task.workflow.instanceId, discussion: task.workflow.phase === 'completed' } : {}), ...(kind === 'model' ? { providerId: task.providerId } : {}), steps: 0, createdAt: Date.now(), updatedAt: Date.now() };
        task.state = 'running'; task.updatedAt = Date.now(); this.store.putTask(task); this.store.putRun(run); this.store.event(task.id, run.id, 'run.started', { provider: kind === 'model' ? task.providerId : 'manual-action' }); return run;
    }
    send(taskId: string, text: string, requestId: string, origin?:MessageOrigin): void {
        if(origin!==undefined){if(!origin||Object.keys(origin).some(key=>!['clientId','eventId','medium'].includes(key))||typeof origin.clientId!=='string'||! /^[a-zA-Z0-9:_-]{1,200}$/.test(origin.clientId)||typeof origin.eventId!=='string'||! /^[a-zA-Z0-9:_-]{1,100}$/.test(origin.eventId)||!['text','audio'].includes(origin.medium))throw new Error('Invalid message origin.');origin={clientId:origin.clientId,eventId:origin.eventId,medium:origin.medium};}
        if (typeof text !== 'string' || !text.trim() || text.length > 32000 || !/^[\w-]{1,100}$/.test(requestId)) throw new Error('Enter a message of up to 32,000 characters.');
        const messageId = `user:${taskId}:${requestId}`;
        if (this.store.messages(taskId).some(message => message.id === messageId)) return;
        this.openTask(taskId);
        const question = this.pendingQuestion(taskId);
        if (question) { if (question.kind !== 'question') throw new Error(question.kind === 'workflow_decision' ? 'Approve or deny the pending step decision first.' : question.kind === 'workflow_tools' ? 'Review the requested step tools above first.' : question.kind === 'workflow_selection' ? 'Select a workflow in the choice above first.' : 'Save or reject the pending tool proposal first.'); this.answerInteractionQuestion(question.id, { text }, messageId, origin); return; }
        this.ensureIdle(taskId);
        // The configured output hook currently enforces only size limits.
        const safe = this.filter.filter(text.trim());
        const run = this.store.transaction(() => {
            this.recoverInterrupted(taskId);
            this.workflows?.start(taskId);
            this.workflows?.feedback(taskId, true);
            const task = this.store.task(taskId);
            if (this.workflows && this.tools.behaviors.forTask(task).workflows !== false && !task.workflowMode && !task.workflow && !this.store.messages(taskId).some(message => message.role === 'user')) task.workflowMode = 'auto';
            if (this.tools.behaviors.forTask(task).automaticTitle !== false && !this.store.messages(taskId).some(message => message.role === 'user')) task.title = task.titleMode==='fixed'?task.title:safe.replace(/\s+/g, ' ').slice(0, 64);
            task.draft = ''; const started = this.newRun(task, 'model');
            this.store.putMessage({ id: messageId, taskId, runId: started.id, role: 'user', text: safe, ...(origin?{origin}:{}), createdAt: Date.now() });
            this.store.event(taskId, started.id, 'message.added', { role: 'user' }); return started;
        }); this.schedule(run);
    }
    resume(taskId: string): void {
        this.ensureIdle(taskId);
        const phase = this.store.task(taskId).workflow?.phase;
        if (phase === 'completed') throw new Error('Choose a next workflow, send a message or complete the task.');
        if (phase === 'review' && !this.store.task(taskId).workflow?.discussion) throw new Error('Approve the step or send feedback before continuing.');
        if (phase === 'blocked') this.workflows?.feedback(taskId);
        if (!this.store.messages(taskId).some(message => message.role === 'user')) throw new Error('Send a message to start this task.');
        const run = this.store.transaction(() => { this.recoverInterrupted(taskId); const next = this.newRun(this.store.task(taskId), 'model'); next.trigger = 'continue'; this.store.putRun(next); return next; }); this.schedule(run);
    }
    /** User-requested standalone invocation uses exactly the model tool execution path. */
    invoke(taskId:string,tool:string,args:Record<string,unknown>):void {
        this.ensureIdle(taskId);
        const { environment, ...parameters } = args;
        if (environment !== undefined && typeof environment !== 'string') throw new SafeToolError('Choose an environment for this action.');
        const run=this.store.transaction(()=>{
            const task=this.store.task(taskId);const started=this.newRun(task,'action');
            this.store.putAction({id:randomUUID(),taskId,runId:started.id,callId:randomUUID(),...this.tools.canonicalCall(tool,task.projectPath),...(typeof environment === 'string' ? {environmentId:environment} : {}),args:parameters,reason:`Run ${tool} through its installed policies. This standalone action does not call the external model.`,state:'requested',createdAt:Date.now(),updatedAt:Date.now()});
            return started;
        });this.schedule(run);
    }
    cancel(taskId: string): void {
        if (isTaskClosed(this.store.task(taskId))) return;
        const question = this.pendingQuestion(taskId);
        const run = this.store.runs(taskId).find(run => active(run) || run.id === question?.runId); if (!run) return;
        this.controllers.get(taskId)?.abort(); this.progress.interrupt(taskId);
        this.store.transaction(() => {
            for (const action of this.store.actions(run.id)) {
                if (['requested', 'preparing', 'running', 'awaiting_approval', 'waiting'].includes(action.state)) {
                    action.state = 'cancelled'; action.error = 'Cancelled by the user.'; action.updatedAt = Date.now(); this.putAction(action);
                    for (const approval of this.store.approvals(action.id).filter(item => item.state === 'pending')) { approval.state = 'revoked'; this.store.putApproval(approval); }
                    this.toolResult(action, JSON.stringify({ error: action.error }));
                }
            }
            this.interactions.invalidate(taskId, item => item.runId === run.id, 'cancelled');
            const task = this.store.task(taskId); if (task.workflow?.waitingFor === question?.id && task.workflow) { task.workflow.waitingFor = undefined; this.store.putTask(task); }
            this.finish(run, 'cancelled');
        });
    }
    async cancelAndWait(taskId: string): Promise<void> {
        this.cancel(taskId); await this.running.get(taskId);
    }
    async respondInteraction(id: string, response: InteractionResponse): Promise<void> {
        const request = this.store.interaction(id);
        if (request.kind === 'tool_proposal' || request.kind === 'workflow_selection' || request.kind === 'workflow_tools' || request.kind === 'workflow_decision') { await this.respondToolInteraction(request, response); return; }
        if (request.kind === 'question') { this.answerInteractionQuestion(id, response as QuestionAnswer); return; }
        if (!response || !('approved' in response) || typeof response.approved !== 'boolean' || Object.keys(response).length !== 1) throw new Error('Choose approve or deny.');
        if (request.state === 'answered' && JSON.stringify(request.response) === JSON.stringify(response)) return;
        if (request.state !== 'pending') throw new Error('This approval is no longer pending.');
        if (request.kind === 'action_approval' && request.actionId) { this.decide(request.actionId, response.approved); return; }
        if (!response.approved) {
            this.ensureIdle(request.taskId);
            const workflow = this.store.task(request.taskId).workflow;
            if (!this.workflows || workflow?.waitingFor !== id || workflow.pending?.revision !== request.revision) throw new Error('This approval is no longer pending.');
            this.store.transaction(() => {
                this.interactions.approve(request, false); this.workflows!.feedback(request.taskId);
                const task = this.store.task(request.taskId); task.state = 'idle'; this.store.putTask(task);
                this.store.putMessage({ id: `decline:${id}`, taskId: task.id, role: 'user', text: 'I requested changes to this step result. I will provide further feedback; no approval was granted.', createdAt: Date.now() });
            }); return;
        }
        await this.approveStep(request.taskId, request.revision!);
    }
    private readonly resolvingInteractions = new Set<string>();
    private async respondToolInteraction(request: InteractionRequest, response: InteractionResponse): Promise<void> {
        if (request.state === 'answered' && JSON.stringify(request.response) === JSON.stringify(response)) return;
        this.ensureIdle(request.taskId, true);
        const task = this.store.task(request.taskId); const workflow = task.workflow;
        if (request.state !== 'pending' || !request.actionId || !request.runId || this.resolvingInteractions.has(request.id) || (request.workflowRunId && workflow?.instanceId !== request.workflowRunId) || (request.stepId && (workflow?.steps[workflow.index]?.id !== request.stepId || workflow.revision !== request.revision))) throw new Error('This proposal is no longer awaiting a response.');
        await this.tools.refreshProject(task.projectPath);
        const action = this.store.action(request.actionId); const run = this.store.run(request.runId); const registration = this.tools.registration(action.tool, task.projectPath, action.method);
        const executor = registration.executor; action.handlerId = registration.handlerId; action.handlerTool = registration.handlerTool;
        if (!executor.respond || action.state !== 'waiting' || run.state !== 'waiting_input' || run.waitingFor !== request.id) throw new Error('This proposal is no longer pending.');
        this.resolvingInteractions.add(request.id);
        try {
            const context = this.tools.context({ projectPath: task.projectPath, signal: AbortSignal.timeout(15000), taskId: task.id, runId: run.id });
            new WorkflowToolScope(this.tools).assert(action.tool, this.store.task(task.id), context, action.method);
            await this.bindEnvironment(action, context);
            const resume = await runToolEnvironment(this.tools.environments, task.projectPath, action.environment, context.signal, async () => {
                this.assertWorkflowAction(action);
                const operation = analyzeToolAction(registration.access, action.args, action.prepared || {});
                this.assertIntentAction(this.store.task(task.id), operation);
                if (action.operation && JSON.stringify(action.operation) !== JSON.stringify(operation)) throw new SafeToolError('Tool operation semantics changed during review. Request this proposal again.');
                const verdict = this.middlewarePolicy(executor, await evaluateToolPolicy(this.policy, action, this.tools.registration(action.tool, task.projectPath, action.method).access, executor, {...context,approvalSettings:this.store.task(task.id).approvalSettings}), action);
                if (this.tools.registration(action.tool, task.projectPath, action.method).revision !== registration.revision) throw new SafeToolError('Tool manifest changed during review. Request this proposal again.');
                if (verdict.decision === 'deny' || (action.authorization && JSON.stringify(action.authorization) !== JSON.stringify(verdict))) throw new SafeToolError('Tool policy changed while this proposal was waiting. Stop and request a new proposal under the current policy.');
                const result = this.filter.filter(this.protectEnvironmentResult(await executor.respond!(request, response, context)));
                // A user may stop the task while a response is being persisted. Never restart it then.
                if (this.store.interaction(request.id).state !== 'pending') return;
                this.store.transaction(() => {
                    request.state = 'answered'; request.response = response; request.result = result; request.resolvedAt = Date.now(); this.store.putInteraction(request);
                    action.state = 'succeeded'; action.result = result; action.progress = captureToolProgress(executor, action, result, this.store.task(action.taskId), true, true); action.updatedAt = Date.now(); this.putAction(action); this.toolResult(action, result);
                    run.state = 'running'; run.waitingFor = undefined; run.outcome = undefined; run.updatedAt = Date.now(); this.store.putRun(run);
                    const latest = this.store.task(task.id);
                    latest.state = 'running'; latest.updatedAt = Date.now(); if (latest.workflow) latest.workflow.waitingFor = undefined; this.store.putTask(latest);
                    if (request.kind === 'workflow_tools') this.store.putMessage({ id: `tool-access:${request.id}`, taskId: task.id, runId: run.id, role: 'user', text: 'approved' in response && response.approved ? `Enabled for this step: ${request.toolAccess!.tools.map(item => item.label).join(', ')}.` : 'Kept the current step tools.', createdAt: Date.now(), localOnly: true });
                    if (request.kind === 'workflow_selection') this.store.putMessage({ id: `selection:${request.id}`, taskId: task.id, runId: run.id, role: 'user', text: JSON.parse(result).text, createdAt: Date.now() });
                    this.store.event(task.id, run.id, 'interaction.answered', { interactionId: request.id });
                });
                return true;
            });
            if (resume) this.schedule(run);
        } finally { this.resolvingInteractions.delete(request.id); }
    }
    private answerInteractionQuestion(id: string, answer: QuestionAnswer, messageId?: string, origin?:MessageOrigin): void {
        const request = this.store.interaction(id);
        if (request.kind !== 'question' || !request.question || !request.actionId || !request.runId) throw new Error('This interaction is not a question.');
        const result = this.filter.filter(questionAnswer(request.question, answer));
        if (request.state === 'answered' && request.result === result) return;
        this.ensureIdle(request.taskId, true);
        const task = this.store.task(request.taskId); const workflow = task.workflow;
        if (request.state !== 'pending' || (request.workflowRunId && workflow?.instanceId !== request.workflowRunId) || (request.stepId && (workflow?.steps[workflow.index]?.id !== request.stepId || workflow.revision !== request.revision))) throw new Error('This question is no longer awaiting an answer.');
        const response = JSON.parse(result) as { text: string };
        const run = this.store.transaction(() => {
            request.state = 'answered'; request.response = answer; request.result = result; request.resolvedAt = Date.now(); this.store.putInteraction(request);
            const action = this.store.action(request.actionId!); const current = this.store.run(request.runId!);
            if (action.state !== 'waiting' || current.waitingFor !== id || current.state !== 'waiting_input') throw new Error('This question is no longer awaiting an answer.');
            action.state = 'succeeded'; action.result = result; action.progress = captureToolProgress({}, action, result, task, true, true); action.updatedAt = Date.now(); this.putAction(action); this.toolResult(action, result);
            current.state = 'running'; current.waitingFor = undefined; current.outcome = undefined; current.updatedAt = Date.now(); this.store.putRun(current);
            task.state = 'running'; task.draft = ''; task.updatedAt = Date.now(); if (workflow) workflow.waitingFor = undefined; this.store.putTask(task);
            this.store.putMessage({ id: messageId || `answer:${id}`, taskId: task.id, runId: current.id, role: 'user', text: response.text, ...(origin?{origin}:{}), createdAt: Date.now() });
            this.store.event(task.id, current.id, 'interaction.answered', { interactionId: id }); return current;
        });
        this.schedule(run);
    }
    decide(actionId: string, approve: boolean): void {
        const action = this.store.action(actionId); const run = this.store.run(action.runId);
        this.openTask(action.taskId);
        if (run.state !== 'awaiting_approval' || action.state !== 'awaiting_approval' || this.controllers.has(run.taskId)) throw new Error('This approval is no longer pending.');
        const approval = this.store.approvals(actionId).find(item => item.state === 'pending');
        if (!approval || approval.fingerprint !== this.fingerprint(action)) throw new Error('Action parameters changed; this approval is invalid.');
        const request = this.interactions.pending(action.taskId, 'action_approval');
        if (!request || request.approvalId !== approval.id) throw new Error('This approval is no longer pending.');
        this.store.transaction(() => {
            this.interactions.approve(request, approve); run.waitingFor = undefined; run.outcome = undefined;
            approval.state = approve ? 'approved' : 'denied'; approval.decidedAt = Date.now(); this.store.putApproval(approval);
            if (!approve) { action.state = 'denied'; action.error = 'The user denied this action.'; this.putAction(action); this.toolResult(action, JSON.stringify({ error: action.error })); }
            run.state = 'running'; this.store.putRun(run); const task = this.store.task(run.taskId); task.state = 'running'; this.store.putTask(task);
            this.store.event(run.taskId, run.id, approve ? 'approval.approved' : 'approval.denied', { actionId });
            this.store.event(run.taskId, run.id, 'performance.span', { stage: 'approval.wait', actionId, status: approve ? 'approved' : 'denied', durationMs: Math.max(0, Date.now() - approval.createdAt) });
        }); this.schedule(run);
    }
    private assertWorkflowAction(action: Action): void {
        const workflow = this.store.task(action.taskId).workflow;
        if (!workflow && action.workflowContext || workflow && (!action.workflowContext || action.workflowContext.workflowRunId !== workflow.instanceId || action.workflowContext.stepId !== (workflow.steps[workflow.index]?.id || '') || action.workflowContext.revision !== workflow.revision)) throw new SafeToolError('The workflow step or version changed. Request a new action; the old permission cannot be reused.');
    }
    private presentAction(action:Action):Action {
        let semantics:import('./tool-results').ToolResultSemantics|undefined;
        try{semantics=this.tools.registration(action.tool,this.store.task(action.taskId).projectPath,action.method).executor.results;}
        catch{semantics=this.tools.catalog().find(entry=>action.handlerId?`${entry.module}/${entry.executor.definition.name}`===action.handlerId:entry.executor.definition.name===(action.handlerTool||action.tool))?.executor.results;}
        return presentAction(action,semantics);
    }
    private putAction(action:Action):void {
        let results:import('./tool-results').ToolResultSemantics|undefined;
        try{results=this.tools.registration(action.tool,this.store.task(action.taskId).projectPath,action.method).executor.results;}catch{/* Persist terminal state even if the capability was removed. */}
        if (!action.outcome && ['succeeded','failed','denied','cancelled','interrupted'].includes(action.state)) action.outcome = { status: action.state === 'succeeded' ? 'succeeded' : ['cancelled','interrupted'].includes(action.state) ? 'cancelled' : 'failed' };
        if(results?.project)action.presentation=results.project(action);
        if(action.state==='succeeded'&&results?.handoff)action.handoff=results.handoff(action);
        if(!['preparing','running'].includes(action.state))delete action.activity;
        this.store.putAction(action);
    }
    private middlewarePolicy(executor: import('./contracts').ToolExecutor, verdict: import('./tool-access').PolicyVerdict, action: Action): import('./tool-access').PolicyVerdict {
        let result = { ...verdict, revision: this.middleware.policyRevision(executor, verdict.revision) };
        if (this.middleware.requiresApproval(executor) && result.decision === 'allow') result = { ...result, decision: executor.approvalDelegation === 'forbidden' ? 'ask' : this.executionApprovals.resolve('ask', executor.approvalScope || 'tools', this.store.task(action.taskId).approvalSettings) };
        return this.middleware.policy(executor, result, action.assessments);
    }
    private fingerprint(action: Action): string { return createHash('sha256').update(JSON.stringify({ tool: action.tool, method: action.method, args: action.args, prepared: action.prepared, review: action.review, assessments: action.assessments, operation: action.operation, workflowContext: action.workflowContext, authorization: action.authorization, environment: action.environment })).digest('hex'); }
    private schedule(run: Run): void {
        run.ownerId=this.ownerId;this.store.putRun(run);
        const controller = new AbortController(); this.controllers.set(run.taskId, controller);
        // Run independently of the RPC call and browser connection.
        const completion = withoutEnvironment(() => this.drive(run.id, controller.signal).catch(() => { /* drive persists a safe error before returning. */ }).finally(() => { this.taskContext.cancelBackground(run.taskId); if (this.controllers.get(run.taskId) === controller) this.controllers.delete(run.taskId); if (this.running.get(run.taskId) === completion) this.running.delete(run.taskId); }));
        this.running.set(run.taskId, completion);
    }
    private current(runId: string, signal: AbortSignal): Run {
        signal.throwIfAborted(); const run = this.store.run(runId); if(run.ownerId!==this.ownerId||run.executionId!==this.store.task(run.taskId).executionId)throw new Error('Execution ownership changed.'); if (!active(run)) throw new Error('Run is no longer active.'); return run;
    }
    private finish(run: Run, state: Run['state'], error?: string): void {
        run.state = state; run.error = error; run.updatedAt = Date.now(); this.store.putRun(run);
        const task = this.store.task(run.taskId); if(task.executionId!==run.executionId)return; task.state = isTaskClosed(task) ? 'completed' : task.workflow?.phase === 'completed' && state === 'completed' ? 'waiting_workflow' : state; task.updatedAt = Date.now();
        if(this.completionPolicy.closes(task,run) && !this.tools.lifecycle?.pending(task)) { task.closedAt=Date.now();task.state='completed'; }
        this.store.putTask(task);
        this.store.event(task.id, run.id, `run.${state}`, error ? { error } : {});
    }
    private toolResult(action: Action, result: string): void { new ActionJournal(this.store).result(action,result); }
    private async bindEnvironment(action: Action, context: ToolContext): Promise<void> {
        if (!action.environmentId) return;
        if (!this.tools.environments) throw new SafeToolError('The selected environment is unavailable. Request a fresh action.');
        const snapshot = await this.tools.environments.snapshot(context.projectPath, action.environmentId);
        if (action.environment && (snapshot.id !== action.environment.id || snapshot.revision !== action.environment.revision)) throw new SafeToolError('Environment changed after preparation. Request a fresh action.');
        action.environment = snapshot; context.environment = snapshot;
    }
    private protectEnvironmentResult(value: string): string {
        const scope = currentEnvironment();
        if (!scope?.secrets.length) return value;
        // Keep structured results valid while masking known values in strings and keys.
        const sanitize = (item: unknown): unknown => typeof item === 'string' ? scope.mask(item) : Array.isArray(item) ? item.map(sanitize) : item && typeof item === 'object' ? Object.fromEntries(Object.entries(item).map(([key,entry]) => [scope.mask(key),sanitize(entry)])) : item;
        try { return JSON.stringify(sanitize(JSON.parse(value))); } catch { return scope.mask(value); }
    }
    private async dispatch(action: Action, signal: AbortSignal, options: { prepareOnly?: boolean; results?: Map<string, string> } = {}): Promise<boolean> {
        const publish = (result: string) => options.results ? options.results.set(action.id, result) : this.toolResult(action, result);
        const run = this.current(action.runId, signal); const task = this.store.task(action.taskId);
        const timing = new TaskTiming(this.store, task.id, run.id, { actionId: action.id, tool: action.tool, ...(action.method ? { method: action.method } : {}) });
        const context: ToolContext = this.tools.context({ activity:{during:async(activity,operation)=>{
            this.current(run.id,signal);
            action.activity=activity;action.updatedAt=Date.now();this.putAction(action);
            try{return await operation();}
            finally{
                delete action.activity;
                const current=this.store.action(action.id);
                if(['preparing','running'].includes(current.state)){delete current.activity;current.updatedAt=Date.now();this.putAction(current);}
            }
        }},taskExecutionId:task.executionId, timing, projectPath: task.projectPath, signal, taskId: task.id, runId: run.id, purpose: task.kind || 'chat', repository: task.repository });
        try {
            action.state='preparing';action.updatedAt=Date.now();this.putAction(action);this.store.event(action.taskId,run.id,'action.preparing',{actionId:action.id});
            await timing.measure('tool.catalog', () => this.tools.refreshProject(task.projectPath));
            new WorkflowToolScope(this.tools).assert(action.tool, this.store.task(task.id), context, action.method);
            const registration = this.tools.registration(action.tool, task.projectPath, action.method);
            const executor = registration.executor; action.handlerId = registration.handlerId; action.handlerTool = registration.handlerTool;
            if (!action.prepared && task.workflow) action.workflowContext = { workflowRunId: task.workflow.instanceId, stepId: task.workflow.steps[task.workflow.index]?.id || '', revision: task.workflow.revision };
            const evaluate = async (prepared = action.prepared) => {
                this.assertWorkflowAction(action);
                const operation = analyzeToolAction(registration.access, action.args, prepared || {});
                this.assertIntentAction(this.store.task(task.id), operation);
                const workflow = this.store.task(task.id).workflow;
                if (workflow && !executor.workflowSupport && !isReadOnly(operation) && (workflow.phase !== 'active' || !workflow.ready || workflow.ready.some(item => item.status === 'unmet'))) throw new SafeToolError(workflow.phase === 'review' ? 'Review discussion permits only reads and workflow decisions. Reopen an allowed step before changing files or running commands.' : 'Assess Ready criteria in an active step before changing files or running commands.');
                if (action.operation && JSON.stringify(action.operation) !== JSON.stringify(operation)) throw new SafeToolError('Tool operation semantics changed after preparation. Request this action again.');
                const verdict = await evaluateToolPolicy(this.policy, { ...action, prepared }, registration.access, executor, {...context,approvalSettings:this.store.task(task.id).approvalSettings});
                if (this.tools.registration(action.tool, task.projectPath, action.method).revision !== registration.revision) throw new SafeToolError('Tool manifest changed during preparation. Request this action again.');
                return this.middlewarePolicy(executor, verdict, action);
            };
            await this.bindEnvironment(action, context);
            return await runToolEnvironment(this.tools.environments, task.projectPath, action.environment, signal, async () => {
                if (executor.available && !executor.available(context)) throw new Error('This tool is not available in this task.');
                const args = action.args;
                if (!action.prepared) {
                    const { prepared, review, assessments } = await timing.measure('tool.prepare', () => observeLocalInference(timing,()=>this.middleware.prepare(executor,args,context))); this.current(run.id, signal);
                    action.operation = analyzeToolAction(registration.access, args, prepared); action.prepared = prepared; action.assessments = assessments;
                    const verdict = await timing.measure('tool.policy', () => evaluate()); this.current(run.id, signal);
                    action.review = this.middleware.review(executor, review, verdict, action.assessments);
                    if (action.environment) action.review.environment = structuredClone(action.environment);
                    action.authorization = verdict;
                    if (verdict.decision === 'deny') throw new SafeToolError('This action is blocked by project policy. Review its access rules in Tools.');
                    if (verdict.decision === 'ask') { this.store.transaction(() => {
                        action.state = 'awaiting_approval'; action.updatedAt = Date.now(); this.putAction(action);
                        const approval = { id: randomUUID(), actionId: action.id, state: 'pending' as const, fingerprint: this.fingerprint(action), createdAt: Date.now() }; this.store.putApproval(approval);
                        const request = this.interactions.create({ key: `approval:${approval.id}`, taskId: action.taskId, runId: run.id, actionId: action.id, approvalId: approval.id, kind: 'action_approval', review: action.review });
                        run.waitingFor = request.id; run.outcome = { kind: 'interaction', interactionId: request.id };
                        this.finish(run, 'awaiting_approval'); this.store.event(action.taskId, run.id, 'action.awaiting_approval', { actionId: action.id });
                    }); return false; }
                    this.putAction(action);
                }
                const verdict = await timing.measure('tool.policy', () => evaluate()); this.current(run.id, signal);
                if (action.authorization && JSON.stringify(action.authorization) !== JSON.stringify(verdict)) throw new SafeToolError('Tool policy changed after this action was prepared. Request the action again under the current policy.');
                if (verdict.decision === 'deny') throw new SafeToolError('This action is no longer allowed by project policy.');
                if (verdict.decision === 'ask') {
                    if (!action.authorization) throw new SafeToolError('This action has no current authorization. Request it again.');
                    const approved = this.store.approvals(action.id).find(item => item.state === 'approved' && item.fingerprint === this.fingerprint(action));
                    if (!approved) {action.state='awaiting_approval';this.putAction(action);return false;}
                }
                if (options.results && (executor.concurrency !== 'parallel-read' || executor.turnControl || executor.interaction || executor.middleware?.length || !action.operation || !isReadOnly(action.operation))) throw new SafeToolError('This implementation cannot execute as a shared read.');
                if (options.prepareOnly) {action.state='requested';action.updatedAt=Date.now();this.putAction(action);return true;}
                action.state = 'running'; action.updatedAt = Date.now(); this.putAction(action); this.store.event(action.taskId, run.id, 'action.running', { actionId: action.id });
                new WorkflowToolScope(this.tools).assert(action.tool, this.store.task(task.id), context, action.method);
                const execution = await this.executions.run({ taskExecutionId:task.executionId, project: task.projectPath, taskId: task.id, runId: run.id, actionId: action.id, toolName: action.tool, method: action.method, environment: action.environment }, signal, async handle => {
                    action.executionId = handle.id; this.putAction(action);
                    const perform = () => observeLocalInference(timing,async () => {
                        const value = await timing.measure('tool.execute', () => this.middleware.execute(executor, args, action.prepared!, { ...context, signal: handle.signal, executionId: handle.id, execution: handle }, action.assessments));
                        return typeof value === 'string' ? this.protectEnvironmentResult(value) : value;
                    });
                    const value = await perform();
                    return typeof value === 'string' ? this.filter.filter(value) : value;
                });
                const raw = execution.value; this.current(run.id, signal);
                if (options.results && typeof raw !== 'string') throw new SafeToolError('Shared reads must return data, not interactions.');
                if (typeof raw !== 'string') {
                    this.store.transaction(() => {
                        const workflow = this.store.task(task.id).workflow;
                        const request = this.interactions.create({ key: `question:${action.id}`, taskId: task.id, runId: run.id, actionId: action.id, ...raw, ...(workflow ? { workflowRunId: workflow.instanceId, stepId: workflow.steps[workflow.index]?.id, revision: workflow.revision } : {}) });
                        action.state = 'waiting'; action.updatedAt = Date.now(); this.putAction(action);
                        run.waitingFor = request.id; run.outcome = { kind: 'interaction', interactionId: request.id };
                        if (workflow) { workflow.waitingFor = request.id; task.workflow = workflow; this.store.putTask(task); }
                        this.finish(run, 'waiting_input');
                    }); return false;
                }
                const result = this.filter.filter(raw);
                const nativeState = this.executions.get(task.projectPath, execution.id)?.state;
                const semantic = executor.results?.outcome?.({ ...action, result });
                if (semantic && !['succeeded','failed','cancelled'].includes(semantic.status)) throw new SafeToolError('Installed executor returned an invalid execution outcome.');
                action.outcome = nativeState !== 'passed' ? { status: nativeState === 'cancelled' ? 'cancelled' : 'failed' } : semantic || { status: 'succeeded' };
                action.progress = captureToolProgress(executor, action, result, this.store.task(task.id), action.outcome.status === 'succeeded');
                this.store.transaction(() => { action.state = 'succeeded'; action.result = result; action.handoff=executor.results?.handoff?.(action); action.updatedAt = Date.now(); this.putAction(action); publish(result); this.store.event(action.taskId, run.id, 'action.succeeded', { actionId: action.id }); });
                return true;
            });
        } catch (error) {
            this.current(run.id, signal);
            this.interactions.invalidate(action.taskId, item => item.actionId === action.id);
            for (const approval of this.store.approvals(action.id).filter(item => item.state === 'pending')) { approval.state = 'revoked'; this.store.putApproval(approval); }
            const code = (error as NodeJS.ErrnoException)?.code;
            const cancelled = !!action.executionId && this.executions.get(task.projectPath, action.executionId)?.state === 'cancelled';
            const safe = cancelled ? 'Execution cancelled. Completed side effects were not rolled back.' : error instanceof Error && error.name === 'SafeToolError' ? error.message : code === 'ENOENT' ? 'File or directory not found. List the repository to discover existing paths.' : code === 'ENOTDIR' ? 'The requested path is not a directory.' : code === 'EACCES' || code === 'EPERM' ? 'The operating system denied access to this path.' : 'The action could not be completed safely.';
            this.store.transaction(() => { action.state = cancelled ? 'cancelled' : 'failed'; action.outcome = { status: cancelled ? 'cancelled' : 'failed' }; action.error = safe; action.updatedAt = Date.now(); this.putAction(action); publish(JSON.stringify({ error: safe })); this.store.event(action.taskId, run.id, 'action.failed', { actionId: action.id, error: safe }); });
            return true;
        }
    }
    private async drive(runId: string, signal: AbortSignal): Promise<void> {
        try {
            const initial=this.store.task(this.store.run(runId).taskId);
            if(initial.workflow?.phase!=='completed')await new TaskTiming(this.store, initial.id, runId).measure('task.observe', async () => this.tools.lifecycle?.observe(initial,{ workspaces: this.tools.workspaces,projectPath:initial.projectPath,taskId:initial.id,signal,purpose:initial.kind||'chat'}));
            for (;;) {
                let run = this.current(runId, signal);
                const pending = this.store.actionRecords(runId).filter(item => ['requested', 'awaiting_approval'].includes(item.state));
                const deferred = new Map<string, string>(); const shared = new Set<string>();
                const taskForTools = this.store.task(run.taskId);
                await this.tools.refreshProject(taskForTools.projectPath);
                const proceed = await this.scheduler.run(pending, {
                    parallelRead: action => {
                        if (!['requested', 'awaiting_approval'].includes(this.store.action(action.id).state)) return false;
                        try {
                            const entry = this.tools.registration(action.tool, taskForTools.projectPath, action.method);
                            const operation = entry.access.analyze?.(action.args, action.prepared || {});
                            return !!operation && isReadOnly(operation) && entry.executor.concurrency === 'parallel-read' && !entry.executor.turnControl && !entry.executor.interaction && !entry.executor.middleware?.length;
                        } catch { return false; }
                    },
                    prepare: action => { shared.add(action.id); return this.dispatch(this.store.action(action.id), signal, { prepareOnly: true, results: deferred }); },
                    execute: async action => {
                        const current = this.store.action(action.id);
                        if (!['requested', 'awaiting_approval'].includes(current.state)) return true;
                        const result = await this.dispatch(current, signal, shared.has(action.id) ? { results: deferred } : {});
                        if (result && this.tools.registration(action.tool, taskForTools.projectPath, action.method).executor.batchControl === 'ordered-barrier' && (this.store.action(action.id).state !== 'succeeded' || this.store.action(action.id).outcome?.status !== 'succeeded')) {
                            for (const dependent of pending.slice(pending.findIndex(item => item.id === action.id) + 1)) {
                                const cancelled = this.store.action(dependent.id); cancelled.state = 'cancelled'; cancelled.error = 'Preceding readiness barrier failed; this operation did not run.'; cancelled.updatedAt = Date.now(); this.putAction(cancelled); this.toolResult(cancelled, JSON.stringify({ error: cancelled.error }));
                            }
                        }
                        if (result) {
                            const completed = this.store.action(action.id); const observedTask = this.store.task(completed.taskId);
                            await new TaskTiming(this.store, observedTask.id, runId, { actionId: action.id }).measure('tool.after_action', async () => this.tools.lifecycle?.afterAction(observedTask, completed, { workspaces: this.tools.workspaces, projectPath: observedTask.projectPath, taskId: observedTask.id, runId, signal, purpose: observedTask.kind || 'chat' }));
                            const updated = this.store.action(action.id); const currentTask = this.store.task(updated.taskId);
                            if (updated.state === 'succeeded' && updated.progress?.eligible) {
                                const checkpoint = taskProgressCheckpoint(currentTask, this.tools.lifecycle?.progress(currentTask));
                                if (checkpoint) { updated.progress = { ...updated.progress, checkpoint }; this.store.putAction(updated); }
                            }
                        }
                        return result;
                    },
                    flush: actions => { for (const action of actions) { const result = deferred.get(action.id); if (result !== undefined) { this.toolResult(action, result); deferred.delete(action.id); } } }
                }, signal);
                if (!proceed) return;
                run = this.current(runId, signal);
                const task = this.store.task(run.taskId);
                if (task.workflow && task.workflow.phase !== 'active' && !(task.workflow.phase === 'completed' && run.discussion && run.workflowRunId === task.workflow.instanceId) && !(task.workflow.phase === 'review' && task.workflow.discussion)) {
                    const state = task.workflow.phase === 'review' ? 'waiting_review' : task.workflow.phase === 'completed' ? 'completed' : task.workflow.phase === 'blocked' ? 'blocked' : 'waiting_input';
                    run.outcome = task.workflow.waitingFor ? { kind: 'interaction', interactionId: task.workflow.waitingFor } : { kind: task.workflow.phase === 'blocked' ? 'blocked' : 'step_result' };
                    this.store.transaction(() => this.finish(run, state)); return;
                }
                if (run.kind === 'action') { this.store.transaction(() => this.finish(run, this.store.actions(runId).some(action => action.state === 'failed' || action.state === 'denied' || action.outcome?.status === 'failed') ? 'failed' : 'completed')); return; }
                const requiredOutcome=task.workflow?undefined:this.tools.behaviors.forTask(task).beforeModel?.(task,()=>this.store.runs(task.id).flatMap(item=>this.store.actionRecords(item.id)));
                if(requiredOutcome){if(requiredOutcome.state==='completed')await this.tools.lifecycle?.assertCompletion(this.store.task(task.id),{ workspaces: this.tools.workspaces,projectPath:task.projectPath,taskId:task.id,runId,signal,purpose:task.kind||'chat'});this.store.transaction(()=>this.finish(run,requiredOutcome.state,requiredOutcome.error));return;}
                const progressState = this.runProgress.assess(task, run, this.store.actionRecords(run.id));
                if (progressState.exhausted) throw new TaskStalled(progressState);
                run.steps++; this.store.putRun(run); this.store.event(run.taskId, run.id, 'model.started', { step: run.steps });
                const timing = new TaskTiming(this.store, task.id, runId, { modelTurn: String(run.steps), ...(task.workflow ? { workflowRunId: task.workflow.instanceId, stepId: task.workflow.steps[task.workflow.index]?.id || '' } : {}) });
                const provider = this.models.resolve(task.providerId);
                const capabilities = provider.capabilities ? await timing.measure('provider.capabilities', () => provider.capabilities!(signal)) : {};
                const parts = await timing.measure('context.instructions', async () => ({ context: await this.context.prompt(task.projectPath, signal, task), workflow: this.workflows ? await this.workflows.prompt(task) : { stable: '', current: '' } }));
                let stableInstructions = parts.context.stable + '\n' + parts.workflow.stable;
                let currentInstructions = [relatedTaskInstructions(task), this.tools.workspaces?.instructions || '', progressState.instructions, attemptInstructions(this.store,task,run), parts.context.current, parts.workflow.current, this.tools.lifecycle?.instructions(this.store.task(task.id)) || '', this.tools.intents.instructions(this.store.task(task.id)), this.executionApprovals.instructions(this.store.task(task.id).approvalSettings)].filter(Boolean).join('\n');
                stableInstructions += '\nBatch independent reads, searches and context lookups in up to eight calls using native batch arguments. Await dependencies; prefer focused excerpts and replacements. Only ordered barriers may accompany operations; other controls and interactions are sole calls.';
                this.current(runId, signal);
                const policy = { responseStyle: 'concise' as const, maxToolCalls: 8, request: { sessionId: task.id + ':' + (task.executionId || 'current'), purpose: 'task' as const, timing }, allowMessage: (!this.tools.lifecycle?.pending(this.store.task(task.id)) || task.workflow?.phase === 'completed' || !!(task.workflow?.phase === 'review' && task.workflow.discussion)) && (task.workflow?.phase === 'completed' || (!task.workflow && task.workflowMode !== 'auto') || !!(task.workflow?.phase === 'review' && task.workflow.discussion)) };
                stableInstructions += '\n' + responseGuidance(policy);
                const definitions = await timing.measure('context.tools', async () => {
                    await this.tools.refreshProject(task.projectPath);
                    const scoped = new WorkflowToolScope(this.tools).entries(this.store.task(task.id), { workspaces: this.tools.workspaces, projectPath: task.projectPath, signal, taskId: task.id, runId, purpose: task.kind || 'chat', repository: task.repository });
                    const referenceEntries = this.store.task(task.id).workflow?.phase === 'active' ? this.tools.catalog(task.projectPath) : scoped.filter(entry => entry.manifestId);
                    const references = capabilityReferences(referenceEntries, { workspaces: this.tools.workspaces, projectPath: task.projectPath, signal, taskId: task.id, runId, purpose: task.kind || 'chat', repository: task.repository });
                    if (references.length) stableInstructions += '\nCAPABILITY IDS: ' + JSON.stringify(references) + '\nCopy an exact references value for step requests; never compose an ID from a function and method name. This is discovery metadata only: unselected methods require access review and current policies still apply.';
                    let entries = scoped.map(item => item.executor.definition);
                    if (this.tools.environments) { currentInstructions += await this.tools.environments.instructions(task.projectPath); entries = await this.tools.environments.definitions(task.projectPath, entries); }
                    return entries;
                });
                const instructions = renderModelInstructions({stable:stableInstructions,current:currentInstructions});
                timing.metric('context.components', { stableTokens: this.taskContext.counter.count(stableInstructions), currentTokens: this.taskContext.counter.count(currentInstructions), toolTokens: this.taskContext.counter.count(JSON.stringify(definitions)) });
                const contextOptions = { windowTokens: capabilities.contextWindowTokens };
                const messages = await timing.measure('context.prepare', () => this.taskContext.prepare(task, definitions, instructions, signal, timing, contextOptions)); this.current(runId, signal);
                this.taskContext.prefetch(task,definitions,instructions,signal,timing,contextOptions);
                const preview = policy.allowMessage ? this.progress.begin(task.id, runId) : undefined;
                const responseStarted = performance.now(); let firstText = false; let acceptingText = true;
                const reply = await timing.measure('model.respond', () => provider.respond(messages, definitions, instructions, signal, policy, { onText: text => {
                    if (!acceptingText || signal.aborted || this.store.run(runId).state !== 'running' || typeof text !== 'string') return;
                    if (!firstText && text.length) { firstText = true; timing.record('model.first_text', performance.now() - responseStarted); }
                    if (preview) this.progress.text(task.id, preview.id, text);
                } })).finally(() => { acceptingText = false; });
                run = this.current(runId, signal);
                timing.usage(reply.usage);
                const text = this.filter.filter(reply.text);
                if (!['message', 'actions'].includes(reply.outcome) || (reply.outcome === 'message' ? reply.calls.length !== 0 : reply.calls.length === 0)) throw new ModelProtocolError('The model provider returned an invalid turn outcome.');
                if (!policy.allowMessage && reply.outcome === 'message') throw new ModelProtocolError('The workflow provider returned a message instead of an explicit action, question or step result. Continue to retry this step.');
                if (reply.outcome === 'message' && !task.workflow) await this.tools.lifecycle?.assertCompletion(this.store.task(task.id),{ workspaces: this.tools.workspaces,projectPath:task.projectPath,taskId:task.id,signal,purpose:task.kind||'chat'});
                this.filter.filter(JSON.stringify(reply.continuation || []));
                this.filter.filter(JSON.stringify(reply.calls));
                if (reply.calls.length > 8 || new Set(reply.calls.map(call => call.id)).size !== reply.calls.length || reply.calls.some(call => this.store.messages(task.id).some(message => message.callId === call.id))) throw new Error('The model returned invalid tool calls.');
                const profiles = this.tools.environments ? (await this.tools.environments.profiles(task.projectPath)) : [];
                const calls=reply.calls.map(call=>{
                    const { environment, ...args } = call.args;
                    if (profiles.length && (typeof environment !== 'string' || !profiles.some(profile => profile.id === environment))) throw new ModelProtocolError('Choose an project environment for every tool invocation.');
                    if (environment !== undefined && !profiles.some(profile => profile.id === environment)) throw new ModelProtocolError('This environment is not available in the current project.');
                    return {...call,...this.tools.call(call.tool,args,task.projectPath), ...(typeof environment === 'string' ? { environmentId: environment } : {})};
                });
                if (reply.calls.length !== 1 && calls.some((call, index) => call.registration?.executor.interaction || call.registration?.executor.turnControl && !(index === 0 && call.registration.executor.batchControl === 'ordered-barrier'))) throw new Error('Only an installed ordered barrier may precede operations; other workflow controls and interactions must run separately.');
                this.store.transaction(() => {
                    this.store.putMessage({ id: randomUUID(), taskId: task.id, runId, role: 'assistant', text, continuation: reply.continuation, ...(calls.some(call => call.registration?.executor.interaction) ? { providerOnly: true } : {}), createdAt: Date.now() });
                    for (const call of calls) this.store.putAction({ id: randomUUID(), taskId: task.id, runId, callId: call.id, modelTurn: run.steps, tool: call.tool, ...(call.environmentId ? { environmentId: call.environmentId } : {}), ...(call.method ? {method:call.method} : {}), args: call.args, reason: `Run ${call.tool} within its validated project scope.`, state: 'requested', createdAt: Date.now(), updatedAt: Date.now() });
                    this.store.event(task.id, runId, 'model.completed', { toolCalls: reply.calls.length });
                    timing.metric('model.batch',{calls:reply.calls.length});
                    if (reply.outcome === 'message') {
                        run.outcome = { kind: 'message' };
                        const reviewing = task.workflow?.phase === 'review'; this.workflows?.finishDiscussion(task.id);
                        const outcome=task.workflow?undefined:this.tools.behaviors.forTask(task).onMessage?.(task);
                        this.finish(run,outcome?.state || (reviewing ? 'waiting_review' : task.workflow?.phase === 'completed' ? 'completed' : task.workflow || task.workflowMode === 'auto' ? 'idle' : 'completed'),outcome?.error);
                    }
                });
                if (preview) this.progress.finish(task.id, preview.id);
                if (reply.outcome === 'message') return;
            }
        } catch (error) {
            const run = this.store.run(runId);
            this.progress.interrupt(run.taskId);
            if (active(run)) this.store.transaction(() => {
                new ActionJournal(this.store).interrupt(run);
                if(!signal.aborted&&error instanceof TaskLifecycleFailure)this.store.event(run.taskId,run.id,'task.lifecycle_failed',{participant:error.participant,phase:error.phase,...(error.code?{code:error.code}:{})});
                if (!signal.aborted && error instanceof ModelConnectionError) run.providerProblem = { ...error.problem, providerId: run.providerId || error.problem.providerId };
                if (!signal.aborted && error instanceof TaskStalled) this.store.event(run.taskId, run.id, 'run.progress_stalled', { used: run.steps, stalledTurns: error.assessment.stalledTurns, reason: error.assessment.reason, repeatedFailures: error.assessment.repeatedFailures });
                this.finish(run, signal.aborted ? 'cancelled' : error instanceof TaskStalled ? 'interrupted' : 'failed', signal.aborted ? undefined : this.safeError(error));
            });
        }
    }
    private recoverInterrupted(taskId:string):void {
        const journal=new ActionJournal(this.store);
        for(const run of this.store.runs(taskId))if(['failed','cancelled','interrupted'].includes(run.state))journal.interrupt(run);
    }
    private safeError(error: unknown): string {
        return error instanceof Error && ['ModelConnectionError', 'ProviderError', 'SafeToolError', 'ModelProtocolError', 'TaskContextError', 'TaskStalled'].includes(error.name) ? error.message : 'The task stopped because of an internal error. Its history is preserved. Review the task before continuing.';
    }
    shutdown(): void { this.taskContext.cancelBackground(); this.stopping=true;clearInterval(this.ownerHeartbeat);for (const controller of this.controllers.values()) controller.abort(); this.store.releaseLease(`runtime:${this.ownerId}`,this.ownerId); }
}

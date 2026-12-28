import { OperationAnalysis } from './tool-policy';
export const TaskService = Symbol('TaskService');
export const TaskServicePath = '/services/governed-tasks';
export type TaskState = 'idle' | 'running' | 'awaiting_approval' | 'waiting_input' | 'waiting_review' | 'waiting_workflow' | 'blocked' | 'completed' | 'failed' | 'cancelled' | 'interrupted';
export type ActionState = 'requested' | 'preparing' | 'awaiting_approval' | 'waiting' | 'running' | 'succeeded' | 'failed' | 'denied' | 'cancelled' | 'interrupted';
export { QuestionOption, UserQuestion, QuestionAnswer } from './interaction';
export interface TaskIntent {id:string;data?:Record<string,string>;}
export interface AcceptanceDependency { workflowRunId: string; stepId: string; revision: number; }
export interface AcceptanceCriterion { id: string; text: string; status: 'open' | 'met' | 'not_verified' | 'deferred'; explanation: string; references: string[]; evidence?: { freshness: 'current' | 'stale'; dependencies: AcceptanceDependency[]; reason?: string }; }
export interface TaskAcceptance { revision: number; criteria: AcceptanceCriterion[]; }
/** An assessment remains model-owned even when its evidence needs revalidation. */
export function acceptanceUnresolved(item: AcceptanceCriterion): boolean { return item.status !== 'met' || item.evidence?.freshness === 'stale'; }
export interface ExecutionOutcome { status: 'succeeded' | 'failed' | 'cancelled'; }
export interface Task { origin?:import('./related-tasks').TaskOrigin; launch?:{executionId:string;digest:string}; creationRequestId?:string; acceptance?: TaskAcceptance; intent?:TaskIntent; approvalSettings?:import('./execution-approvals').ExecutionApprovals; titleMode?: 'automatic' | 'fixed'; executionId?: string; scheduleId?: string; completion?: 'manual' | 'on-result'; maintenance?: Record<string, unknown>; providerId: string; id: string; projectPath: string; title: string; state: TaskState; draft: string; createdAt: number; updatedAt: number; closedAt?: number; workflowHistory?: import('./workflow-run').WorkflowRun[]; kind?: string; repository?: string; repositoryRevision?: string; workflowMode?: 'chat' | 'auto' | 'selected'; workflow?: import('./workflow-run').WorkflowRun; }

export type ExecutionState = Pick<Task, 'intent' | 'approvalSettings' | 'providerId' | 'state' | 'draft' | 'updatedAt' | 'closedAt' | 'workflow' | 'workflowHistory' | 'workflowMode' | 'maintenance' | 'completion' | 'acceptance'>;
export interface TaskExecution { ownerId?:string; id: string; taskId: string; number: number; requestKey: string; trigger: 'user' | 'schedule' | 'manual'; scheduledFor?: number; createdAt: number; context: ExecutionState; }

/** Display provenance only; it never grants permissions or changes model input. */
export interface MessageOrigin { clientId:string; eventId:string; medium:'text'|'audio'; }
export interface Message { origin?:MessageOrigin; executionId?: string; id: string; taskId: string; runId?: string; role: 'user' | 'assistant' | 'tool'; text: string; resultRef?: string; createdAt: number; callId?: string; continuation?: unknown[]; localOnly?: boolean; providerOnly?: boolean; }
export interface Run { trigger?: 'continue'; executionId?: string; ownerId?: string; id: string; taskId: string; state: TaskState; kind: 'model' | 'action'; workflowRunId?: string; discussion?: boolean; steps: number; outcome?: import('./interaction').TurnOutcome; waitingFor?: string; error?: string; providerId?: string; providerProblem?: import('./model-connection').ModelProblem; createdAt: number; updatedAt: number; }
export interface ReadFileSummary { path: string; status: 'pending' | 'reading' | 'read' | 'failed' | 'denied' | 'cancelled'; error?: string; }
export interface ActionProgress { eligible: boolean; request?: string; value?: string; checkpoint?: string; }
export interface ActionPresentation { args?:Record<string,unknown>; omitResult?:boolean; readFiles?:ReadFileSummary[]; }
export interface ToolPreparationAssessment { middleware: string; version: string; data: Record<string, unknown>; }
export interface ActionActivity { source:string; label:string; }
export interface Action { controls?:import('./conversation-service').ConversationAction[]; activity?:ActionActivity; content?:import('./conversation-content').ConversationBlock[]; assessments?: ToolPreparationAssessment[]; outcome?: ExecutionOutcome; review?: Record<string, unknown>; presentation?:ActionPresentation; handoff?:Record<string,unknown>; resultRef?: string; progress?: ActionProgress; modelTurn?: number; environment?: import('./environment-service').EnvironmentSnapshot; environmentId?: string; id: string; executionId?: string; taskId: string; runId: string; callId: string; tool: string; method?: string; handlerId?: string; handlerTool?: string; args: Record<string, unknown>; reason: string; state: ActionState; prepared?: Record<string, unknown>; operation?: OperationAnalysis; workflowContext?: { workflowRunId: string; stepId: string; revision: number }; authorization?: { decision: 'allow' | 'ask' | 'deny'; revision: string; category: string }; result?: string; readFiles?: ReadFileSummary[]; error?: string; createdAt: number; updatedAt: number; }
export interface Approval { id: string; actionId: string; state: 'pending' | 'approved' | 'denied' | 'revoked'; fingerprint: string; createdAt: number; decidedAt?: number; }
export interface TaskEvent { id: number; taskId: string; runId?: string; type: string; data: Record<string, unknown>; createdAt: number; }
export interface ModelTokenUsage { inputTokens: number; cachedInputTokens: number; outputTokens: number; }
export interface TaskModelUsage extends ModelTokenUsage { calls: number; }
export interface TaskContextUsage {
    components?: {stableTokens:number;currentTokens:number;toolTokens:number};
    transport?: {mode:string;inputItems:number;sentItems:number;continuation:string};
    batches?: {responses:number;multiCallResponses:number;calls:number};
    background?: {committed:number;discarded:number};
    preparations: number;
    reused: number;
    compactions: number;
    savedTokens: number;
    last?: { decision: string; reason: string; afterTokens: number; capacityTokens: number; fixedTokens: number; headroomTokens: number; triggerTokens: number; targetTokens: number; checkpointVersion: number };
    lastCompaction?: { reason: string; beforeTokens: number; afterTokens: number; savedTokens: number };
}
export interface TaskTimingSummary { stage: string; count: number; totalMs: number; maxMs: number; }
export interface ModelResponsePreview { id: string; runId: string; text: string; state: 'waiting' | 'streaming' | 'interrupted'; startedAt: number; }
export type TaskExecutionSummary = Omit<TaskExecution, 'context'> & { state:TaskState; closedAt?:number };
export interface TaskHistoryRequest { limit:number; before?:string; }
export interface TaskHistoryPage { hasMore:boolean; nextBefore?:string; limit:number; }
export interface TaskHistorySlice {queuedActionIds:string[];pendingInteractionIds:string[]; messages:Message[];actions:Action[];interactions:import('./interaction').InteractionRequest[];history:TaskHistoryPage; }
export interface TaskLocalInferenceUsage {
    requests:number; failures:number; cacheHits:number; coalesced:number; retries:number; rejected?:{reason:string;count:number}[];
    models:{id:string;requests:number;failures:number;inputTokens:number;outputTokens:number;generationMs:number}[];
}
export interface TaskSnapshot {queuedActionIds?:string[];localInference?:TaskLocalInferenceUsage;pendingInteractionIds?:string[]; history?:TaskHistoryPage; currentExecutionId?:string; contextUsage?: TaskContextUsage; modelUsage?: TaskModelUsage; execution?: TaskExecutionSummary; executions?: TaskExecutionSummary[]; response?: ModelResponsePreview; timings?: TaskTimingSummary[]; providerId?: string; providerName?: string; task: Task; messages: Message[]; runs: Run[]; actions: Action[]; interactions: import('./interaction').InteractionRequest[]; approvals: Approval[]; events: TaskEvent[]; }
export interface TaskService {
    /** User conversations only; repository research is a system job exposed via projectContext. */
    list(projectPath: string): Promise<Task[]>;
    create(projectPath: string, intent?:TaskIntent, requestId?:string): Promise<Task>;
    followUpOptions(taskId: string): Promise<import('./task-continuation').TaskContinuationOption[]>;
    startFollowUp(taskId: string, continuationId: string, requestId: string): Promise<Task>;
    complete(taskId: string, acceptanceRevision?: number): Promise<void>;
    setWorkflow(taskId: string, choice: string): Promise<void>;
    executionHistory(taskId:string,before?:number):Promise<{items:TaskExecutionSummary[];nextBefore?:number}>;
    snapshot(taskId: string, executionId?: string, history?:TaskHistoryRequest): Promise<TaskSnapshot>;
    saveDraft(taskId: string, text: string): Promise<void>;
    send(taskId: string, text: string, requestId: string, origin?:MessageOrigin): Promise<void>;
    resume(taskId: string): Promise<void>;
    cancel(taskId: string): Promise<void>;
    respondInteraction(interactionId: string, response: import('./interaction').InteractionResponse): Promise<void>;
    readFiles(taskId: string, paths: string[]): Promise<void>;
    /** Resolve an editor file URI in this task's repository view. */
    repositoryFile(taskId: string, repository: string, path: string): Promise<string>;
    projectContext(projectPath: string): Promise<import('./project-context').ProjectContextIndex>;
    contextTopics(projectPath: string, repository: string, topics: string[]): Promise<import('./project-context').ContextSelection>;
    analyzeProject(projectPath: string): Promise<void>;
    analyzeRepository(projectPath: string, repository: string): Promise<Task>;
}

/** This projection describes one execution. Closing it makes that conversation read-only; a later execution never reopens its history. Workflow completion and manual conversation closure remain independent. */
export function isTaskClosed(task: Task): boolean {
    return task.closedAt !== undefined;
}

/** Canonical operation of an installed handler, retained for evidence and compact presentation. */
export function toolOperation(action: Action): string { return action.handlerTool || action.tool; }

export function taskActivity(task:Task):'working'|'attention'|'none'{
    if(isTaskClosed(task))return 'none';
    if(task.state==='running')return 'working';
    return ['awaiting_approval','waiting_input','waiting_review','waiting_workflow','failed','interrupted','blocked'].includes(task.state)||task.state==='idle'&&task.workflow?.phase==='active'?'attention':'none';
}

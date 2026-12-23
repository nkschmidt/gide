import { OperationAnalysis } from './tool-policy';
export const TaskService = Symbol('TaskService');
export const TaskServicePath = '/services/governed-tasks';
export type TaskState = 'idle' | 'running' | 'awaiting_approval' | 'waiting_input' | 'waiting_review' | 'waiting_workflow' | 'blocked' | 'completed' | 'failed' | 'cancelled' | 'interrupted';
export type ActionState = 'requested' | 'awaiting_approval' | 'waiting' | 'running' | 'succeeded' | 'failed' | 'denied' | 'cancelled' | 'interrupted';
export { QuestionOption, UserQuestion, QuestionAnswer } from './interaction';
export interface Task { maintenance?: Record<string, unknown>; providerId: string; id: string; projectPath: string; title: string; state: TaskState; draft: string; createdAt: number; updatedAt: number; closedAt?: number; workflowHistory?: import('./workflow-run').WorkflowRun[]; kind?: 'chat' | 'repository-analysis'; repository?: string; repositoryRevision?: string; workflowMode?: 'chat' | 'auto' | 'selected'; workflow?: import('./workflow-run').WorkflowRun; }
export interface Message { id: string; taskId: string; runId?: string; role: 'user' | 'assistant' | 'tool'; text: string; resultRef?: string; createdAt: number; callId?: string; continuation?: unknown[]; localOnly?: boolean; providerOnly?: boolean; }
export interface Run { id: string; taskId: string; state: TaskState; kind: 'model' | 'action'; workflowRunId?: string; discussion?: boolean; steps: number; outcome?: import('./interaction').TurnOutcome; waitingFor?: string; error?: string; providerId?: string; providerProblem?: import('./model-connection').ModelProblem; createdAt: number; updatedAt: number; }
export interface ReadFileSummary { path: string; status: 'pending' | 'reading' | 'read' | 'failed' | 'denied' | 'cancelled'; error?: string; }
export interface ActionProgress { eligible: boolean; failed?: boolean; request?: string; value?: string; checkpoint?: string; }
export interface Action { resultRef?: string; progress?: ActionProgress; modelTurn?: number; environment?: import('./environment-service').EnvironmentSnapshot; environmentId?: string; id: string; executionId?: string; taskId: string; runId: string; callId: string; tool: string; method?: string; handlerId?: string; handlerTool?: string; args: Record<string, unknown>; reason: string; state: ActionState; prepared?: Record<string, unknown>; operation?: OperationAnalysis; workflowContext?: { workflowRunId: string; stepId: string; revision: number }; authorization?: { decision: 'allow' | 'ask' | 'deny'; revision: string; category: string }; result?: string; readFiles?: ReadFileSummary[]; error?: string; createdAt: number; updatedAt: number; }
export interface Approval { id: string; actionId: string; state: 'pending' | 'approved' | 'denied' | 'revoked'; fingerprint: string; createdAt: number; decidedAt?: number; }
export interface TaskEvent { id: number; taskId: string; runId?: string; type: string; data: Record<string, unknown>; createdAt: number; }
export interface TaskTimingSummary { stage: string; count: number; totalMs: number; maxMs: number; }
export interface ModelResponsePreview { id: string; runId: string; text: string; state: 'waiting' | 'streaming' | 'interrupted'; startedAt: number; }
export interface TaskSnapshot { response?: ModelResponsePreview; timings?: TaskTimingSummary[]; providerId?: string; providerName?: string; task: Task; messages: Message[]; runs: Run[]; actions: Action[]; interactions: import('./interaction').InteractionRequest[]; approvals: Approval[]; events: TaskEvent[]; }
export interface TaskService {
    /** User conversations only; repository research is a system job exposed via projectContext. */
    list(projectPath: string): Promise<Task[]>;
    create(projectPath: string): Promise<Task>;
    followUpOptions(taskId: string): Promise<import('./workflow-service').WorkflowSummary[]>;
    startFollowUp(taskId: string, workflowId: string, requestId: string): Promise<Task>;
    complete(taskId: string): Promise<void>;
    setWorkflow(taskId: string, choice: string): Promise<void>;
    snapshot(taskId: string): Promise<TaskSnapshot>;
    saveDraft(taskId: string, text: string): Promise<void>;
    send(taskId: string, text: string, requestId: string): Promise<void>;
    resume(taskId: string): Promise<void>;
    cancel(taskId: string): Promise<void>;
    respondInteraction(interactionId: string, response: import('./interaction').InteractionResponse): Promise<void>;
    readFiles(taskId: string, paths: string[]): Promise<void>;
    projectContext(projectPath: string): Promise<import('./project-context').ProjectContextIndex>;
    contextTopics(projectPath: string, repository: string, topics: string[]): Promise<import('./project-context').ContextSelection>;
    analyzeProject(projectPath: string): Promise<void>;
    analyzeRepository(projectPath: string, repository: string): Promise<Task>;
}

/** Workflow completion and task closure are independent. Task closure is terminal. A completed chat turn alone does not close its task. */
export function isTaskClosed(task: Task): boolean {
    return task.closedAt !== undefined;
}

/** Canonical operation of an installed handler, retained for evidence and compact presentation. */
export function toolOperation(action: Action): string { return action.handlerTool || action.tool; }

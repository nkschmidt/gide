import { WorkflowStep } from './workflow-service';
/** Capability IDs are owned by installed features, not enumerated by the engine. */
export type WorkflowOperation = string;
export interface CriterionResult { index: number; status: 'met' | 'unmet' | 'not_applicable'; explanation: string; references: string[]; }
export interface WorkflowArtifact { path: string; digest: string; }
export interface ResourceComparison { resource: { type: string; id: string }; baseline: string; target?: string; origin: string; }
export interface WorkflowObservation { fingerprint: string; data?: Record<string, unknown>; summary?: string; }
export interface WorkflowDecision { id:string; key:string; stepId:string; title:string; summary:string; artifacts:WorkflowArtifact[]; inputs:Record<string,number>; approvedAt:number; }
export interface WorkflowStepResult { decisions?:string[]; comparisons?: ResourceComparison[]; stepId: string; revision: number; summary: string; ready: CriterionResult[]; done: CriterionResult[]; artifacts: WorkflowArtifact[]; approvedAt?: number; inputs: Record<string, number>; observations?: Record<string, WorkflowObservation>; }
export interface WorkflowRun {
    continuation?: {kind:'conversation';requestId:string;at:number};
    termination?: {status:'cancelled';reason:string;at:number};
    comparisons?: ResourceComparison[];
    instanceId: string; startedAt: number; completedAt?: number; nextWorkflows: string[]; input?: { workflowRunId: string; requestId: string };
    id: string; name: string; definitionRevision: number; steps: WorkflowStep[]; index: number;
    phase: 'draft' | 'active' | 'blocked' | 'review' | 'completed'; revision: number;
    decisions?:WorkflowDecision[];
    revalidation?:{target:string;steps:string[];acceptance?:import('./task-service').TaskAcceptance};
    ready?: CriterionResult[]; pending?: WorkflowStepResult; results: WorkflowStepResult[];
    notice?: string; state: Record<string, unknown>;
    waitingFor?: string;
    history?: { result: WorkflowStepResult; invalidatedAt: number; reason: string }[];
    discussion?: boolean;
    rework?: { target: string; from: string; reason: string; reference?: string; revision: number };
}

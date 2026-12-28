/** Immutable, selected historical input. It never carries approvals or execution grants. */
export interface TaskContextReference { kind: 'message' | 'result'; id: string; digest: string; }
export interface TaskOrigin {
    taskId: string; executionId: string; requestKey: string; requestDigest: string;
    summary: string; references: TaskContextReference[];
    workflow?: { id: string; name: string; revision: number; digest: string };
}
export interface RelatedTaskRequest {
    key: string; title: string; prompt: string; workflowId: string | null;
    context: { summary: string; references: { kind: 'message' | 'result'; id: string }[] };
}

import { workflowLineage } from '../core/workflow-lineage';
import { WorkflowRun } from '../../../common/workflow-run';
import { HarnessStore, ToolContext } from '../core/contracts';
import { JournalWorkflowState, WorkflowStateStore } from '../core/workflow-state';
import { SafeToolError } from '../core/tool-errors';
export interface RepositoryWork { branch: string; base: string; head: string; }
const namespace = 'repository-work';
export function repositoryWork(run: WorkflowRun): Record<string, RepositoryWork> { return (run.state?.[namespace] || {}) as Record<string, RepositoryWork>; }
export class RepositoryWorkflowState {
    private readonly state: WorkflowStateStore;
    constructor(private readonly store: HarnessStore, state?: WorkflowStateStore) { this.state = state || new JournalWorkflowState(store); }
    branch(context: ToolContext, repository: string): RepositoryWork | undefined {
        if (!context.taskId) return undefined;
        for (const run of workflowLineage(this.store.task(context.taskId))) { const branch = this.state.read<Record<string, RepositoryWork>>(run, namespace)?.[repository]; if (branch) return branch; }
        return undefined;
    }
    record(context: ToolContext, repository: string, value: RepositoryWork): void {
        if (!value || [value.branch, value.base, value.head].some(field => typeof field !== 'string' || !field.trim())) throw new SafeToolError('Repository work requires explicit feature branch, agreed base branch and comparison commit.');
        const run = this.store.task(context.taskId!).workflow!;
        this.state.write(context, namespace, { ...this.state.read<Record<string, RepositoryWork>>(run, namespace), [repository]: value });
    }
}

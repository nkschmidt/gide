import { WorkflowRun } from '../../../common/workflow-run';
import { HarnessStore, ToolContext } from '../core/contracts';
import { JournalWorkflowState, WorkflowStateStore } from '../core/workflow-state';
export interface RepositoryWork { branch: string; base: string; head: string; }
const namespace = 'repository-work';
export function repositoryWork(run: WorkflowRun): Record<string, RepositoryWork> { return (run.state?.[namespace] || {}) as Record<string, RepositoryWork>; }
export class RepositoryWorkflowState {
    private readonly state: WorkflowStateStore;
    constructor(private readonly store: HarnessStore, state?: WorkflowStateStore) { this.state = state || new JournalWorkflowState(store); }
    branch(context: ToolContext, repository: string): RepositoryWork | undefined { const run = context.taskId ? this.store.task(context.taskId).workflow : undefined; return run ? this.state.read<Record<string, RepositoryWork>>(run, namespace)?.[repository] : undefined; }
    record(context: ToolContext, repository: string, value: RepositoryWork): void { const run = this.store.task(context.taskId!).workflow!; this.state.write(context, namespace, { ...this.state.read<Record<string, RepositoryWork>>(run, namespace), [repository]: value }); }
}

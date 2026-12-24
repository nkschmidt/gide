import { isTaskClosed } from '../../../common/task-service';
import { WorkflowRun } from '../../../common/workflow-run';
import { HarnessStore, ToolContext } from './contracts';
import { SafeToolError } from './tool-errors';
/** Namespaced feature data is opaque to the workflow state machine. */
export interface WorkflowStateStore {
    read<T>(run: WorkflowRun, namespace: string): T | undefined;
    write<T>(context: ToolContext, namespace: string, value: T): void;
}
export class JournalWorkflowState implements WorkflowStateStore {
    constructor(private readonly store: HarnessStore) {}
    read<T>(run: WorkflowRun, namespace: string): T | undefined { return structuredClone(run.state?.[namespace]) as T | undefined; }
    write<T>(context: ToolContext, namespace: string, value: T): void {
        if (!context.taskId || !/^[a-z][a-z0-9-]{0,80}$/.test(namespace)) throw new SafeToolError('Invalid workflow feature state.');
        context.signal.throwIfAborted(); const task = this.store.task(context.taskId);
        if (isTaskClosed(task) || task.workflow?.phase !== 'active') throw new SafeToolError('Feature state requires an active workflow.');
        task.workflow.state = { ...task.workflow.state, [namespace]: structuredClone(value) }; task.updatedAt = Date.now();
        this.store.putTask(task); this.store.event(task.id, context.runId, 'workflow.feature_state', { namespace });
    }
}

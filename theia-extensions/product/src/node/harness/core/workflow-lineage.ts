import { Task } from '../../../common/task-service';
import { WorkflowRun } from '../../../common/workflow-run';
/** Explicit input edges, never an arbitrary previous workflow or a Git-specific fallback. */
export function workflowLineage(task: Task): WorkflowRun[] {
    const result: WorkflowRun[] = []; const seen = new Set<string>(); let current = task.workflow || (task.workflowMode === 'chat' ? [...task.workflowHistory || []].reverse().find(item => item.phase === 'completed' && item.continuation?.kind === 'conversation') : undefined);
    while (current && !seen.has(current.instanceId)) {
        result.push(current); seen.add(current.instanceId);
        current = current.input ? task.workflowHistory?.find(item => item.instanceId === current!.input!.workflowRunId && item.phase === 'completed') : undefined;
    }
    return result;
}

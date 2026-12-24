import { Run, Task } from '../../../common/task-service';
/** The launch source chooses a completion mode; the engine applies one common rule. */
export interface TaskCompletionPolicy {
    closes(task: Task, run: Run): boolean;
}
export class ResultCompletionPolicy implements TaskCompletionPolicy {
    closes(task: Task, run: Run): boolean { return !task.acceptance?.criteria.some(item => item.status !== 'met') && task.completion === 'on-result' && run.state === 'completed' && (!task.workflow || task.workflow.phase === 'completed'); }
}

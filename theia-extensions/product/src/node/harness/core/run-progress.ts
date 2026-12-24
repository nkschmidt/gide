import { Action, Run, Task } from '../../../common/task-service';
import { requestProgress } from './tool-progress';
export interface RunProgressAssessment { reason: 'no_progress' | 'repeated_failure'; repeatedFailures: number; used: number; stalledTurns: number; exhausted: boolean; instructions: string; message: string; }
export interface RunProgressPolicy { assess(task: Task, run: Run, actions: readonly Action[]): RunProgressAssessment; }
/** One policy for every task. There is no ceiling on productive model turns. */
export class ProgressRunPolicy implements RunProgressPolicy {
    constructor(readonly maximumStalledTurns = 8, readonly maximumRepeatedFailures = maximumStalledTurns) { if ([maximumStalledTurns, maximumRepeatedFailures].some(value => !Number.isInteger(value) || value < 1)) throw new Error('Invalid stalled-turn threshold.'); }
    assess(task: Task, run: Run, actions: readonly Action[]): RunProgressAssessment {
        const requests = new Set<string>(); const values = new Set<string>(); const checkpoints = new Set<string>(); const failures = new Map<string, number>(); let lastProgress = 0;
        for (const action of actions) {
            if (action.taskId !== task.id || !action.modelTurn || action.runId !== run.id) continue;
            const evidence = action.progress; const request = evidence?.request || requestProgress(action);
            if (['failed', 'denied', 'cancelled', 'interrupted'].includes(action.state) || action.outcome && action.outcome.status !== 'succeeded') { failures.set(request, (failures.get(request) || 0) + 1); continue; }
            if (action.state !== 'succeeded' || evidence?.eligible === false) continue;
            let advanced = !requests.has(request); requests.add(request);
            if (evidence?.value) { advanced ||= !values.has(evidence.value); values.add(evidence.value); }
            if (evidence?.checkpoint) { const changed = !checkpoints.has(evidence.checkpoint); if (changed) failures.clear(); advanced ||= changed; checkpoints.add(evidence.checkpoint); }
            if (advanced) lastProgress = Math.max(lastProgress, action.modelTurn);
        }
        const stalledTurns = Math.max(0, run.steps - lastProgress);
        let repeatedFailures = 0; for (const count of failures.values()) repeatedFailures = Math.max(repeatedFailures, count); const repeated = repeatedFailures >= this.maximumRepeatedFailures;
        return { reason: repeated ? 'repeated_failure' : 'no_progress', repeatedFailures, used: run.steps, stalledTurns, exhausted: stalledTurns >= this.maximumStalledTurns || repeated,
            instructions: `EXECUTION PROGRESS: no fixed model-turn limit. ${stalledTurns} turns without new progress. Continue useful work; change approach for repeated requests, unchanged results or errors. Work pauses after ${this.maximumStalledTurns} stalled turns or ${this.maximumRepeatedFailures} failures of the same request without a verified state change. Never repeat side effects just to show progress.`,
            message: repeated ? `Paused because the same operation failed or was denied ${this.maximumRepeatedFailures} times without a verified state change. Review the repeated error before continuing. History and completed actions are saved; nothing restarts automatically.` : `Paused after ${this.maximumStalledTurns} consecutive model turns without new progress. Repeated requests, unchanged observations or errors indicate a possible loop. History and completed actions are saved. Review the blocker, then Continue to retry; completed actions are not replayed automatically.` };
    }
}
export class TaskStalled extends Error { constructor(readonly assessment: RunProgressAssessment) { super(assessment.message); this.name = 'TaskStalled'; } }

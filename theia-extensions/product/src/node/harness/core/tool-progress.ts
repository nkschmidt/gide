import { createHash } from 'crypto';
import { Action, ActionProgress, Task } from '../../../common/task-service';
import { ToolExecutor } from './contracts';
/** Semantic data comes from installed implementations, never model claims of progress. */
export interface ToolProgressEvidence { request: unknown; value?: unknown; }
export interface ToolProgressReporter { observe(args: Record<string, unknown>, prepared: Record<string, unknown>, result: string): ToolProgressEvidence | undefined; }
export function canonical(value: unknown): string {
    return JSON.stringify(value, (_key, item) => item && typeof item === 'object' && !Array.isArray(item) ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item) ?? 'null';
}
export function progressDigest(value: unknown): string { return createHash('sha256').update(canonical(value)).digest('hex'); }
export const jsonProgress: ToolProgressReporter = { observe: (args, _prepared, result) => ({ request: args, value: JSON.parse(result) }) };
/** A missing reporter conservatively credits only a previously unseen successful request. */
export function requestProgress(action: Action): string { return progressDigest([[action.tool, action.method, action.environmentId], action.args]); }
export function taskProgressCheckpoint(task: Task, observations?: Record<string, unknown>): string | undefined {
    const workflow = task.workflow;
    if (!workflow && !Object.keys(observations || {}).length) return undefined;
    return progressDigest({ workflow: workflow ? { instance: workflow.instanceId, step: workflow.steps[workflow.index]?.id, index: workflow.index, phase: workflow.phase, ready: workflow.ready?.map(item => [item.index, item.status]), done: workflow.pending?.done.map(item => [item.index, item.status]), branches: workflow.branches, edits: workflow.edits } : undefined, observations: Object.keys(observations || {}).length ? observations : undefined });
}
export function captureToolProgress(executor: Pick<ToolExecutor, 'progress' | 'turnControl' | 'interaction'>, action: Action, result: string, task: Task, passed = true, humanResponse = false): ActionProgress {
    if (!passed) return { eligible: false, failed: true, request: requestProgress(action) };
    try {
        const evidence = humanResponse ? { request: {}, value: result } : executor.progress ? executor.progress.observe(action.args, action.prepared || {}, result) : { request: executor.turnControl || executor.interaction ? {} : action.args };
        if (!evidence) return { eligible: false };
        const namespace = [action.tool, action.method, action.environmentId];
        const checkpoint = taskProgressCheckpoint(task);
        return { eligible: true, request: progressDigest([namespace, evidence.request]), ...(evidence.value !== undefined ? { value: progressDigest([namespace, evidence.request, evidence.value]) } : {}), ...(checkpoint ? { checkpoint } : {}) };
    } catch { return { eligible: false }; }
}

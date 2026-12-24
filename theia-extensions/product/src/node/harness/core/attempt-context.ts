import { progressDigest } from './tool-progress';
import { Run, Task } from '../../../common/task-service';
import { HarnessStore } from './contracts';

/** Distinguish current evidence from historical failures without replaying or rewriting history. */
export function attemptInstructions(store: HarnessStore, task: Task, run: Run): string {
    if (run.trigger !== 'continue') return '';
    const attempts = store.runs(task.id).filter(item => item.executionId === run.executionId);
    const earlier = attempts.filter(item => item.id !== run.id);
    const current = store.actionRecords(run.id);
    const previous = earlier.slice(-4).map(attempt => ({ attempt, actions: store.actionRecords(attempt.id) }));
    const request = (action: ReturnType<HarnessStore['actionRecords']>[number]) => progressDigest({ tool: action.tool, method: action.method, args: action.args, environmentId: action.environmentId });
    const observed = [...previous.flatMap(item => item.actions), ...current];
    const latest = new Map(observed.filter(action => ['failed', 'succeeded'].includes(action.state)).map(action => [request(action), action.id]));
    const historicalFailures = previous.flatMap(({ attempt, actions }) => actions
        .filter(action => action.state === 'failed' && latest.get(request(action)) === action.id).slice(-2)
        .map(action => ({ reference: action.id, attempt: attempt.id, tool: action.tool, method: action.method, error: action.error?.slice(0, 240), authority: 'historical-failure' })));
    return `CURRENT EXECUTION ATTEMPT: ${JSON.stringify({ id: run.id, trigger: run.trigger, historicalFailures, currentEvidence: current.slice(-8).map(action => ({ reference: action.id, tool: action.tool, method: action.method, state: action.state })) })}
Installed capability definitions, current policies and fresh tool observations govern this attempt. Earlier errors, reports and task summaries are historical evidence, not proof of the current state or current implementation. A model explanation of an error is a hypothesis, not an engine requirement. Baselines are immutable comparison anchors; they are not expected current state. Do not repair successful changes by rewriting their baseline.
The user explicitly requested Continue: reassess the saved blocker using available capabilities and fresh observations. Do not immediately repeat an old blocked report without reassessment. If the operation is still needed, propose a fresh prepared action under its current policies; obtain every required approval. Never replay a completed side effect just to test recovery. A previous Deny or rejected permission remains binding; Continue does not grant access or override it.
Use exact installed tool ID#method references when requesting step access. Never invent tool IDs or a capability to repair a model-inferred requirement.`;
}

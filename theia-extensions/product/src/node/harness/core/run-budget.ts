import { createHash } from 'crypto';
import { Action, Run, Task } from '../../../common/task-service';

export interface RunBudgetState {
    rule: 'turns' | 'progress'; used: number; remaining?: number; stalledTurns?: number; exhausted: boolean; instructions: string; message: string;
}
export interface RunBudgetPolicy { assess(task: Task, run: Run, actions: readonly Action[]): RunBudgetState; }
export class FixedRunBudget implements RunBudgetPolicy {
    constructor(private readonly turns: number | ((task: Task) => number)) { }
    assess(task: Task, run: Run): RunBudgetState {
        const limit = typeof this.turns === 'number' ? this.turns : this.turns(task);
        if (!Number.isInteger(limit) || limit < 1) throw new Error('Invalid run budget.');
        const remaining = Math.max(0, limit - run.steps);
        return { rule: 'turns', used: run.steps, remaining, exhausted: !remaining,
            instructions: `RUN BUDGET: ${remaining} model turns remain in this run (including this response). Prioritize the requested deliverable. A run limit pauses work; it does not mean success.`,
            message: `Paused after ${limit} model turns in this run. History and completed actions are saved. Continue to resume without repeating completed actions.` };
    }
}
/** An autonomous job continues while it obtains new successful observations; repeated outputs do not buy more turns. */
export class ProgressRunBudget implements RunBudgetPolicy {
    constructor(private readonly maximumStalledTurns = 8) { if (!Number.isInteger(maximumStalledTurns) || maximumStalledTurns < 1) throw new Error('Invalid progress budget.'); }
    assess(_task: Task, run: Run, actions: readonly Action[]): RunBudgetState {
        const seen = new Set<string>(); let lastProgress = 0;
        for (const action of actions) {
            if (action.state !== 'succeeded' || !action.result || !action.modelTurn) continue;
            const signature = createHash('sha256').update(JSON.stringify([action.tool, action.method, action.result])).digest('hex');
            if (!seen.has(signature)) { seen.add(signature); lastProgress = Math.max(lastProgress, action.modelTurn); }
        }
        const stalledTurns = Math.max(0, run.steps - lastProgress);
        return { rule: 'progress', used: run.steps, stalledTurns, exhausted: stalledTurns >= this.maximumStalledTurns,
            instructions: `EXECUTION PROGRESS: this run has no fixed model-turn limit. Continue until the requested deliverable is saved. ${stalledTurns} consecutive turns have produced no new successful tool results. Repeated identical outputs and failed actions do not advance progress; correct errors rather than repeating them.`,
            message: `Analysis paused after ${this.maximumStalledTurns} consecutive model turns without new successful tool results. Review the repeated actions or errors, then retry. History and completed actions are saved.` };
    }
}
export class DefaultRunBudget implements RunBudgetPolicy {
    private readonly research = new ProgressRunBudget();
    private readonly bounded = new FixedRunBudget(task => task.workflow || task.workflowMode === 'auto' ? 80 : 12);
    assess(task: Task, run: Run, actions: readonly Action[]): RunBudgetState {
        return (task.kind === 'repository-analysis' ? this.research : this.bounded).assess(task, run, actions);
    }
}
export class RunBudgetExceeded extends Error {
    constructor(readonly assessment: RunBudgetState) { super(assessment.message); this.name = 'RunBudgetExceeded'; }
}

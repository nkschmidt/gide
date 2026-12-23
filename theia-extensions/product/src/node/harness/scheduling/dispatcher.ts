import { randomUUID } from 'crypto';
import { TaskSchedule } from '../../../common/schedule-service';
import { ScheduleStore, TaskStarter } from './contracts';
import { Clock, TriggerCalculator } from './triggers';
/** Durable triggers start regular engine executions; no browser, model or OS-specific scheduler. */
export class ScheduleDispatcher {
    private readonly owner = randomUUID();
    private ticking = false;
    private stopped = false;
    constructor(private readonly store: ScheduleStore, private readonly starter: TaskStarter, private readonly triggers: TriggerCalculator, private readonly clock: Clock) { }
    async tick(): Promise<void> {
        if (this.ticking || this.stopped)
            return;
        const now = this.clock.now();
        if (!this.store.lease(this.owner, now, now + 30000))
            return;
        this.ticking = true;
        try {
            for (const entry of this.store.all()) {
                if (!this.store.lease(this.owner, this.clock.now(), this.clock.now() + 30000))
                    break;
                let s = entry;
                try {
                    if (s.activeExecutionId) {
                        const task = this.starter.inspect(s.taskId);
                        if (task.executionId === s.activeExecutionId && (task.closedAt !== undefined || ['failed', 'cancelled'].includes(task.state))) {
                            const ended = this.starter.executions(s.taskId).find(e => e.id === s.activeExecutionId)!;
                            s = this.store.save({ ...s, activeExecutionId: undefined, last: { executionId: ended.id, state: task.state, at: task.updatedAt }, nextAt: s.trigger.kind === 'after-completion' ? this.triggers.next(s.trigger, now, task.updatedAt) : s.nextAt, updatedAt: now }, s.version);
                        }
                    }
                    if (!s.enabled || s.nextAt === undefined || s.nextAt > now)
                        continue;
                    const key = `${s.id}:${s.generation}:${s.nextAt}`;
                    const known = this.store.occurrence(key);
                    if (known && known.status !== 'dispatching') {
                        this.advance(s, now, known.executionId);
                        continue;
                    }
                    if (s.activeExecutionId || s.misfire === 'skip' && now - s.nextAt > 60000) {
                        this.store.record({ key, scheduleId: s.id, scheduledFor: s.nextAt, status: 'skipped', error: s.activeExecutionId ? 'Previous execution is not settled.' : 'Missed scheduled time.' });
                        this.advance(s, now);
                        continue;
                    }
                    await this.dispatch(s, key, s.nextAt, 'schedule');
                }
                catch (error) {
                    try {
                        const current = this.store.get(s.id);
                        this.store.save({ ...current, error: error instanceof Error ? error.message : 'Schedule dispatch failed.', updatedAt: now }, current.version);
                    }
                    catch { /* Concurrent edit/removal wins. */ }
                }
            }
        }
        finally {
            this.ticking = false;
            this.store.release(this.owner);
        }
    }
    private advance(s: TaskSchedule, now: number, executionId?: string): void {
        this.store.save({ ...s, enabled: s.trigger.kind === 'once' ? false : s.enabled, nextAt: this.triggers.next(s.trigger, now), activeExecutionId: executionId || s.activeExecutionId, error: undefined, updatedAt: now }, s.version);
    }
    private async dispatch(s: TaskSchedule, key: string, scheduledFor: number, trigger: 'schedule' | 'manual'): Promise<void> {
        const existing = this.starter.executions(s.taskId).find(item => item.requestKey === key);
        this.store.record({ key, scheduleId: s.id, scheduledFor, status: 'dispatching' });
        try {
            const execution = existing || await this.starter.start({ taskId: s.taskId, projectPath: s.projectPath, requestKey: key, prompt: s.prompt, approvalSettings:s.approvals, workflowId: s.workflowId, trigger, scheduledFor });
            this.store.record({ key, scheduleId: s.id, scheduledFor, status: 'started', executionId: execution.id });
            const current = this.store.get(s.id);
            if (trigger === 'schedule' && current.generation === s.generation)
                this.advance(current, this.clock.now(), execution.id);
            else
                this.store.save({ ...current, activeExecutionId: execution.id, error: undefined, updatedAt: this.clock.now() }, current.version);
        }
        catch (error) {
            const message = error instanceof Error ? error.message : 'Execution could not start.';
            this.store.record({ key, scheduleId: s.id, scheduledFor, status: 'failed', error: message });
            const current = this.store.get(s.id);
            if (current.generation === s.generation) {
                this.advance(current, this.clock.now());
                const next = this.store.get(s.id);
                this.store.save({ ...next, error: message }, next.version);
            }
            throw error;
        }
    }
    async runNow(id: string): Promise<void> { const s = this.store.get(id); if (s.activeExecutionId)
        throw new Error('The previous execution has not settled.'); await this.dispatch(s, `${id}:manual:${randomUUID()}`, this.clock.now(), 'manual'); }
    stop(): void { this.stopped = true; this.store.release(this.owner); }
}

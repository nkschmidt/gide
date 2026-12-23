import { performance } from 'perf_hooks';
import { HarnessStore } from './contracts';
/** Durations use a monotonic clock. Metadata contains identifiers, never prompts or output. */
export interface ExecutionTiming {
    measure<T>(stage: string, operation: () => Promise<T>): Promise<T>;
}
export class TaskTiming implements ExecutionTiming {
    constructor(private readonly store: HarnessStore, private readonly taskId: string, private readonly runId?: string, private readonly metadata: Record<string, string> = {}) { }
    record(stage: string, durationMs: number): void { this.store.event(this.taskId, this.runId, 'performance.span', { ...this.metadata, stage, status: 'succeeded', durationMs: Math.max(0, durationMs) }); }
    async measure<T>(stage: string, operation: () => Promise<T>): Promise<T> {
        const started = performance.now(); let status = 'failed';
        try { const result = await operation(); status = 'succeeded'; return result; }
        finally { this.store.event(this.taskId, this.runId, 'performance.span', { ...this.metadata, stage, status, durationMs: Math.max(0, performance.now() - started) }); }
    }
}

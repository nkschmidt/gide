import { performance } from 'perf_hooks';
import { HarnessStore } from './contracts';
/** Durations use a monotonic clock. Metadata contains identifiers, never prompts or output. */
export interface ExecutionTiming {
    metric?(name: string, values: Record<string, string | number>): void;
    record?(stage: string, durationMs: number): void;
    usage?(usage: import('../../../common/task-service').ModelTokenUsage | undefined): void;
    measure<T>(stage: string, operation: () => Promise<T>): Promise<T>;
}
export class TaskTiming implements ExecutionTiming {
    constructor(private readonly store: HarnessStore, private readonly taskId: string, private readonly runId?: string, private readonly metadata: Record<string, string> = {}) { }
    metric(name: string, values: Record<string, string | number>): void { this.store.event(this.taskId, this.runId, 'performance.metric', { ...this.metadata, metric: name, ...values }); }
    usage(usage: import('../../../common/task-service').ModelTokenUsage | undefined): void {
        if (!usage) return;
        const keys = ['inputTokens', 'cachedInputTokens', 'outputTokens'] as const;
        if (keys.some(key => !Number.isSafeInteger(usage[key]) || usage[key] < 0) || usage.cachedInputTokens > usage.inputTokens) return;
        this.store.event(this.taskId, this.runId, 'model.usage', { ...this.metadata, ...Object.fromEntries(keys.map(key => [key, usage[key]])) });
    }
    record(stage: string, durationMs: number): void { this.store.event(this.taskId, this.runId, 'performance.span', { ...this.metadata, stage, status: 'succeeded', durationMs: Math.max(0, durationMs) }); }
    async measure<T>(stage: string, operation: () => Promise<T>): Promise<T> {
        const started = performance.now(); let status = 'failed';
        try { const result = await operation(); status = 'succeeded'; return result; }
        finally { this.store.event(this.taskId, this.runId, 'performance.span', { ...this.metadata, stage, status, durationMs: Math.max(0, performance.now() - started) }); }
    }
}

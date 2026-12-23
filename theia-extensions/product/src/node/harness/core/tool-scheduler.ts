/** Implementations opt in to shared reads; unknown operations and mutations are barriers. */
export interface ScheduledTools<T> {
    parallelRead(item: T): boolean;
    prepare(item: T): Promise<boolean>;
    execute(item: T): Promise<boolean>;
    flush(items: readonly T[]): void;
}
export interface ToolScheduler {
    run<T>(items: readonly T[], tools: ScheduledTools<T>, signal: AbortSignal): Promise<boolean>;
}
export class BoundedToolScheduler implements ToolScheduler {
    constructor(readonly concurrency = 4) { if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 8) throw new Error('Invalid tool concurrency.'); }
    async run<T>(items: readonly T[], tools: ScheduledTools<T>, signal: AbortSignal): Promise<boolean> {
        for (let index = 0; index < items.length;) {
            signal.throwIfAborted(); const first = items[index++];
            if (!tools.parallelRead(first)) { if (!await tools.execute(first)) return false; continue; }
            const group = [first];
            while (index < items.length && group.length < this.concurrency && tools.parallelRead(items[index])) group.push(items[index++]);
            try {
                // No execution starts until every member clears its own preparation,
                // policy and approval. A pending approval pauses the whole group.
                for (const item of group) if (!await tools.prepare(item)) return false;
                const results = await Promise.allSettled(group.map(item => tools.execute(item)));
                const failure = results.find((result): result is PromiseRejectedResult => result.status === 'rejected');
                if (failure) throw failure.reason;
                if (results.some(result => result.status === 'fulfilled' && !result.value)) return false;
            } finally { tools.flush(group); }
        }
        return true;
    }
}

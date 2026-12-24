/** Shared/exclusive process-local leases. Installed adapters supply canonical resource keys. */
export interface ResourceLock { key: string; mode: 'read' | 'write'; }
export interface ResourceLockManager { run<T>(resources: readonly ResourceLock[], signal: AbortSignal, operation: () => Promise<T>): Promise<T>; }
interface Waiter { mode: ResourceLock['mode']; grant(release: () => void): void; reject(error: unknown): void; signal: AbortSignal; abort(): void; }
interface LockState { readers: number; writer: boolean; queue: Waiter[]; }
export class LocalResourceLocks implements ResourceLockManager {
    private readonly states = new Map<string, LockState>();
    async run<T>(resources: readonly ResourceLock[], signal: AbortSignal, operation: () => Promise<T>): Promise<T> {
        const selected = new Map<string, ResourceLock['mode']>();
        for (const resource of resources) { if (!resource.key || !['read','write'].includes(resource.mode)) throw new Error('Invalid resource lock.'); selected.set(resource.key, resource.mode === 'write' || selected.get(resource.key) === 'write' ? 'write' : 'read'); }
        const releases: (() => void)[] = [];
        try {
            for (const [key, mode] of [...selected].sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0)) releases.push(await this.acquire(key, mode, signal));
            signal.throwIfAborted(); return await operation();
        } finally { for (const release of releases.reverse()) release(); }
    }
    private acquire(key: string, mode: ResourceLock['mode'], signal: AbortSignal): Promise<() => void> {
        signal.throwIfAborted();
        const state = this.states.get(key) || { readers: 0, writer: false, queue: [] }; this.states.set(key, state);
        return new Promise((grant, reject) => {
            const waiter: Waiter = { mode, signal, grant, reject, abort: () => {
                const index = state.queue.indexOf(waiter); if (index < 0) return;
                state.queue.splice(index, 1); signal.removeEventListener('abort', waiter.abort); reject(signal.reason); this.drain(key, state);
            } };
            state.queue.push(waiter); signal.addEventListener('abort', waiter.abort, { once: true }); this.drain(key, state);
        });
    }
    private drain(key: string, state: LockState): void {
        while (!state.writer && state.queue.length) {
            const next = state.queue[0]; if (next.mode === 'write' && state.readers) break;
            state.queue.shift(); next.signal.removeEventListener('abort', next.abort);
            if (next.mode === 'write') state.writer = true; else state.readers++;
            let released = false;
            next.grant(() => { if (released) return; released = true; if (next.mode === 'write') state.writer = false; else state.readers--; this.drain(key, state); });
            if (state.writer) break;
        }
        if (!state.writer && !state.readers && !state.queue.length) this.states.delete(key);
    }
}

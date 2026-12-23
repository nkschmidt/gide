import { currentEnvironment } from './execution-context';
import { randomUUID } from 'crypto';
import { ToolJob } from '../../../common/project-tool-service';

export interface ExecutionStorage {
    renew(owner:string,expiresAt:number):void;
    release(owner:string):void;
    put(record: ToolJob): void;
    get(project: string, id: string): ToolJob | undefined;
    list(project: string, taskId?: string, taskExecutionId?:string): ToolJob[];
}
export interface ExecutionScope { taskExecutionId?:string; environment?: import('../../../common/environment-service').EnvironmentSnapshot; project: string; taskId?: string; runId?: string; actionId?: string; toolName: string; method?: string; }
export interface ExecutionHandle { id: string; signal: AbortSignal; output(chunk: Buffer): void; update(value: Partial<ToolJob>): void; }
export interface ToolExecutionLifecycle {
    run<T>(scope: ExecutionScope, signal: AbortSignal, operation: (handle: ExecutionHandle) => Promise<T>): Promise<{ id: string; value: T }>;
    get(project: string, id: string): ToolJob | undefined;
    list(project: string, taskId?: string, taskExecutionId?:string): ToolJob[];
    cancel(project: string, id: string): boolean;
    handle(project: string, id: string): ExecutionHandle;
    stop(): Promise<void>;
}
export class MemoryExecutionStorage implements ExecutionStorage {
    private records = new Map<string, ToolJob>();
    renew(_owner:string,_expiresAt:number):void{}
    release(_owner:string):void{}
    put(record: ToolJob): void { this.records.set(record.id, structuredClone(record)); }
    get(project: string, id: string): ToolJob | undefined { const record = this.records.get(id); return record?.project === project ? structuredClone(record) : undefined; }
    list(project: string, taskId?: string, taskExecutionId?:string): ToolJob[] { return [...this.records.values()].filter(item => item.project === project && (taskId === undefined || item.taskId === taskId) && (taskExecutionId === undefined || item.taskExecutionId === taskExecutionId)).reverse().slice(0, 50).map(item => structuredClone(item)); }
}
/** Every tool implementation shares this lifecycle. Handlers receive cooperative cancellation;
 * native adapters additionally terminate their process group. Cancellation is not rollback.
 */
export class ToolExecutions implements ToolExecutionLifecycle {
    private readonly active = new Map<string, { project: string; controller: AbortController; handle: ExecutionHandle; done: Promise<unknown> }>();
    private stopping = false;
    private readonly ownerId=randomUUID();
    private readonly heartbeat:ReturnType<typeof setInterval>;
    constructor(readonly storage: ExecutionStorage) {storage.renew(this.ownerId,Date.now()+30000);this.heartbeat=setInterval(()=>storage.renew(this.ownerId,Date.now()+30000),10000);this.heartbeat.unref(); }
    get(project: string, id: string): ToolJob | undefined { return this.storage.get(project, id); }
    list(project: string, taskId?: string, taskExecutionId?:string): ToolJob[] { return this.storage.list(project, taskId, taskExecutionId); }
    handle(project: string, id: string): ExecutionHandle { const item = this.active.get(id); if (!item || item.project !== project) throw new Error('Execution is not active in this project.'); return item.handle; }
    cancel(project: string, id: string): boolean { const item = this.active.get(id); if (!item || item.project !== project) return false; item.handle.update({ state: 'cancelling' }); item.controller.abort(); return true; }
    async stop(): Promise<void> { this.stopping = true; clearInterval(this.heartbeat); const entries = [...this.active.entries()]; for (const [id, item] of entries) this.cancel(item.project, id); await Promise.allSettled(entries.map(([, item]) => item.done));this.storage.release(this.ownerId); }
    async run<T>(scope: ExecutionScope, signal: AbortSignal, operation: (handle: ExecutionHandle) => Promise<T>): Promise<{ id: string; value: T }> {
        signal.throwIfAborted(); if (this.stopping) throw new Error('The application is stopping. Nothing was run.');
        const record: ToolJob = { id: randomUUID(), ownerId:this.ownerId, ...scope, executor: 'handler', state: 'running', startedAt: Date.now(), output: '', truncated: false };
        const controller = new AbortController(); let bytes = 0;
        const save = () => this.storage.put(record);
        const handle: ExecutionHandle = { id: record.id, signal: controller.signal,
            update: value => { const { id, project, taskId, taskExecutionId, ownerId, runId, actionId, ...metadata } = value; Object.assign(record, metadata); save(); },
            output: chunk => { const environment=currentEnvironment(); if(environment?.snapshot.hasSecrets&&!environment.reviewedOutput)return; const kept = chunk.subarray(0, Math.max(0, 262144 - bytes)); bytes += kept.length; record.output += kept.toString('utf8'); if (kept.length < chunk.length) record.truncated = true; save(); }
        };
        save(); const abort = () => { handle.update({ state: 'cancelling' }); controller.abort(); }; signal.addEventListener('abort', abort, { once: true }); if (signal.aborted) abort();
        const done = Promise.resolve().then(async () => {
            try {
                controller.signal.throwIfAborted(); const value = await operation(handle);
                if (controller.signal.aborted) { record.state = 'cancelled'; throw controller.signal.reason; }
                if (['running', 'cancelling'].includes(record.state)) record.state = 'passed';
                // Full results already belong to task message/result storage. Keep a bounded retrieval excerpt.
                if (typeof value === 'string') { record.result = value.slice(0, 12000); record.resultTruncated = value.length > 12000; }
                return { id: record.id, value };
            } catch (error) {
                record.state = controller.signal.aborted ? 'cancelled' : 'failed';
                record.error = controller.signal.aborted ? 'Execution cancelled. Completed side effects were not rolled back.' : error instanceof Error && error.name === 'SafeToolError' ? error.message : 'Tool execution failed.';
                throw error;
            } finally { record.finishedAt = Date.now(); save(); this.active.delete(record.id); signal.removeEventListener('abort', abort); }
        });
        this.active.set(record.id, { project: scope.project, controller, handle, done }); return done;
    }
}

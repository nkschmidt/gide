import { randomUUID } from 'crypto';
import { TaskExecution, ExecutionState } from '../../../common/task-service';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, chmodSync } from 'fs';
import { dirname } from 'path';
import { Action, Approval, isTaskClosed, Message, Run, Task, TaskEvent } from '../../../common/task-service';
import { HarnessStore } from '../core/contracts';
import { InteractionRequest } from '../../../common/interaction';
import { createHash } from 'crypto';
import { TaskCheckpoint, TaskResult } from '../../../common/task-memory';
import { historyDigest } from '../core/task-memory-history';

export class SqliteStore implements HarnessStore {
    private readonly db: DatabaseSync;
    private transactionDepth = 0;
    constructor(file: string) {
        mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
        this.db = new DatabaseSync(file); chmodSync(file, 0o600);
        const version = Number(this.db.prepare('PRAGMA user_version').get()!.user_version);
        if (![0, 8].includes(version) || version === 0 && this.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' LIMIT 1").get()) { this.db.close(); throw new Error('Unsupported task database format. Only the current format is supported; use a new task database.'); }
        this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
            CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY, project_path TEXT NOT NULL, body TEXT NOT NULL);
            CREATE INDEX IF NOT EXISTS tasks_project ON tasks(project_path);
            CREATE TABLE IF NOT EXISTS task_executions(id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id), number INTEGER NOT NULL, request_key TEXT NOT NULL, body TEXT NOT NULL, UNIQUE(task_id,number), UNIQUE(task_id,request_key));
            CREATE TABLE IF NOT EXISTS runtime_leases(key TEXT PRIMARY KEY, owner TEXT NOT NULL, expires_at INTEGER NOT NULL);
            CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id), state TEXT NOT NULL, body TEXT NOT NULL);
            CREATE UNIQUE INDEX IF NOT EXISTS one_active_run ON runs(task_id) WHERE state IN ('running','awaiting_approval');
            CREATE TABLE IF NOT EXISTS messages(id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id), body TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS actions(id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES runs(id), body TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS approvals(id TEXT PRIMARY KEY, action_id TEXT NOT NULL REFERENCES actions(id), body TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT NOT NULL REFERENCES tasks(id), run_id TEXT, type TEXT NOT NULL, data TEXT NOT NULL, created_at INTEGER NOT NULL, execution_id TEXT NOT NULL);
            CREATE INDEX IF NOT EXISTS runs_task ON runs(task_id);
            CREATE INDEX IF NOT EXISTS messages_task ON messages(task_id);
            CREATE INDEX IF NOT EXISTS messages_execution ON messages(task_id,json_extract(body,'$.executionId'));
            CREATE INDEX IF NOT EXISTS runs_execution ON runs(task_id,json_extract(body,'$.executionId'));
            CREATE INDEX IF NOT EXISTS events_execution ON events(task_id,execution_id,id);
            CREATE INDEX IF NOT EXISTS actions_run ON actions(run_id);
            CREATE INDEX IF NOT EXISTS approvals_action ON approvals(action_id);
            CREATE INDEX IF NOT EXISTS events_task ON events(task_id,id);
            CREATE TABLE IF NOT EXISTS interactions(id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id), request_key TEXT NOT NULL, body TEXT NOT NULL, UNIQUE(task_id,request_key));
            CREATE INDEX IF NOT EXISTS interactions_task ON interactions(task_id);
            CREATE INDEX IF NOT EXISTS interactions_execution ON interactions(task_id,json_extract(body,'$.executionId'));
            CREATE TABLE IF NOT EXISTS task_results(id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id), text TEXT NOT NULL);
            CREATE INDEX IF NOT EXISTS task_results_task ON task_results(task_id);
            CREATE TABLE IF NOT EXISTS task_checkpoints(id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id), version INTEGER NOT NULL, execution_id TEXT NOT NULL, body TEXT NOT NULL, UNIQUE(task_id,execution_id,version));
            CREATE INDEX IF NOT EXISTS task_checkpoints_task ON task_checkpoints(task_id,version);`);
        this.db.exec('PRAGMA user_version=8');
    }
    close(): void { this.db.close(); }
    transaction<T>(operation: () => T): T {
        const depth = this.transactionDepth++;
        const savepoint = `harness_${depth}`;
        try {
            this.db.exec(depth ? `SAVEPOINT ${savepoint}` : 'BEGIN IMMEDIATE');
            try {
                const result = operation();
                this.db.exec(depth ? `RELEASE SAVEPOINT ${savepoint}` : 'COMMIT');
                return result;
            } catch (error) {
                this.db.exec(depth ? `ROLLBACK TO SAVEPOINT ${savepoint}` : 'ROLLBACK');
                if (depth) this.db.exec(`RELEASE SAVEPOINT ${savepoint}`);
                throw error;
            }
        } finally { this.transactionDepth--; }
    }
    private get<T>(table: string, id: string): T {
        const row = this.db.prepare(`SELECT body FROM ${table} WHERE id=?`).get(id);
        if (!row) throw new Error('The requested record does not exist.');
        return JSON.parse(row.body as string);
    }
    private list<T>(table: string, column: string, id: string): T[] { return this.db.prepare(`SELECT body FROM ${table} WHERE ${column}=? ORDER BY rowid`).all(id).map(row => JSON.parse(row.body as string)); }
    tasks(projectPath: string): Task[] { return this.list<Task>('tasks', 'project_path', projectPath).map(item=>this.task(item.id)).sort((a, b) => b.updatedAt - a.updatedAt); }
    private static readonly contextKeys = ['intent','approvalSettings','providerId','state','draft','updatedAt','closedAt','workflow','workflowHistory','workflowMode','maintenance','completion','acceptance'] as const;
    task(id: string, executionId?: string): Task {
        const identity = this.get<Task>('tasks', id);
        const execution = this.get<TaskExecution>('task_executions', executionId || identity.executionId!);
        if (execution.taskId !== id) throw new Error('Execution does not belong to this task.');
        return { ...identity, ...execution.context, executionId: execution.id };
    }
    executions(taskId: string, before?:number): TaskExecution[] { return this.db.prepare('SELECT body FROM task_executions WHERE task_id=? AND number<? ORDER BY number DESC LIMIT 50').all(taskId,before??Number.MAX_SAFE_INTEGER).reverse().map(row=>JSON.parse(String(row.body))); }
    executionForRequest(taskId:string,requestKey:string):TaskExecution|undefined{const row=this.db.prepare('SELECT body FROM task_executions WHERE task_id=? AND request_key=?').get(taskId,requestKey);return row?JSON.parse(String(row.body)):undefined;}
    private context(task: Task): ExecutionState { return Object.fromEntries(SqliteStore.contextKeys.filter(key=>task[key]!==undefined).map(key=>[key,task[key]])) as unknown as ExecutionState; }
    private writeExecution(execution: TaskExecution): void { this.db.prepare('INSERT INTO task_executions VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body,request_key=excluded.request_key').run(execution.id,execution.taskId,execution.number,execution.requestKey,JSON.stringify(execution)); }
    putTask(task: Task): void {
        this.transaction(()=>{
            const previous=this.db.prepare('SELECT body FROM tasks WHERE id=?').get(task.id);
            const identity=previous?JSON.parse(previous.body as string) as Task:undefined;
            if(identity && task.executionId && task.executionId!==identity.executionId) throw new Error('This task execution is no longer current.');
            task.executionId = identity ? (task.executionId || identity.executionId!) : randomUUID();
            const record={...task}; for(const key of SqliteStore.contextKeys) delete (record as unknown as Record<string,unknown>)[key];
            this.db.prepare('INSERT INTO tasks VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body').run(task.id,task.projectPath,JSON.stringify(record));
            const execution=identity?this.get<TaskExecution>('task_executions',task.executionId):{id:task.executionId,taskId:task.id,number:1,requestKey:'initial',trigger:'user' as const,createdAt:task.createdAt,context:this.context(task)};
            this.writeExecution({...execution,context:this.context(task)});
        });
    }
    beginExecution(taskId: string, context: ExecutionState, input: {ownerId?:string;requestKey:string;trigger:'schedule'|'manual';scheduledFor?:number}): TaskExecution {
        return this.transaction(()=>{
            const existing=this.executions(taskId);const duplicate=this.executionForRequest(taskId,input.requestKey);if(duplicate)return duplicate;
            const task=this.task(taskId);if(task.state==='idle' && task.intent && !task.closedAt && existing.some(item=>item.requestKey!=='initial') || !['idle','completed','cancelled','failed','interrupted'].includes(task.state)||task.workflow && task.workflow.phase!=='completed' && !task.closedAt && !['cancelled','failed'].includes(task.state)||this.interactions(taskId).some(item=>item.state==='pending')||this.runs(taskId).some(item=>['running','awaiting_approval'].includes(item.state)))throw new Error('The previous execution has not settled.');
            const initial=existing.length===1 && existing[0].requestKey==='initial' && !this.messageRecords(taskId).length && !task.workflow;
            const execution:TaskExecution={id:initial?existing[0].id:randomUUID(),taskId,number:initial?1:existing[existing.length-1].number+1,createdAt:Date.now(),...input,context};
            this.writeExecution(execution);const identity=this.get<Task>('tasks',taskId);identity.executionId=execution.id;this.db.prepare('UPDATE tasks SET body=? WHERE id=?').run(JSON.stringify(identity),taskId);return execution;
        });
    }
    lease(key:string,owner:string,now:number,expiresAt:number):boolean { return this.db.prepare('INSERT INTO runtime_leases VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET owner=excluded.owner,expires_at=excluded.expires_at WHERE runtime_leases.owner=excluded.owner OR runtime_leases.expires_at<=?').run(key,owner,expiresAt,now).changes===1; }
    releaseLease(key:string,owner:string):void { this.db.prepare('DELETE FROM runtime_leases WHERE key=? AND owner=?').run(key,owner); }
    private scope<T extends {executionId?:string}>(table:string,taskId:string,executionId?:string):T[]{const id=executionId||this.task(taskId).executionId;const records=this.db.prepare(`SELECT body FROM ${table} WHERE task_id=? AND (json_extract(body,'$.executionId')=? OR json_extract(body,'$.executionId') IS NULL) ORDER BY rowid`).all(taskId,id!).map(row=>JSON.parse(String(row.body)) as T);if(records.some(item=>!item.executionId))throw new Error(table==='messages'?'Unsupported task message format.':'Unsupported execution record.');return records.filter(item=>item.executionId===id);}
    private storeResult(taskId: string, text: string): string {
        const id = 'result:' + createHash('sha256').update(taskId).update('\0').update(text).digest('hex');
        this.db.prepare('INSERT OR IGNORE INTO task_results VALUES(?,?,?)').run(id, taskId, text); return id;
    }
    result(taskId: string, id: string): TaskResult {
        const row = this.db.prepare('SELECT text FROM task_results WHERE id=? AND task_id=?').get(id, taskId);
        if (!row) throw new Error('Result not found in this task.'); return { id, taskId, text: row.text as string };
    }
    messageRecords(taskId: string, executionId?: string): Message[] {
        const records = this.scope<Message>('messages', taskId, executionId);
        if (records.some(message => message.role === 'tool' && (!message.resultRef || message.text !== ''))) throw new Error('Unsupported task message format. Only referenced tool results are supported.');
        return records;
    }
    messages(taskId: string, executionId?: string): Message[] { return this.messageRecords(taskId, executionId).map(message => message.resultRef ? { ...message, text: this.result(taskId, message.resultRef).text } : message); }
    putMessage(message: Message): void {
        message.executionId ||= message.runId ? this.run(message.runId).executionId : this.task(message.taskId).executionId;
        const stored = message.role === 'tool' ? { ...message, resultRef: message.resultRef && !message.text ? message.resultRef : this.storeResult(message.taskId, message.text), text: '' } : message;
        this.db.prepare('INSERT INTO messages VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body').run(message.id, message.taskId, JSON.stringify(stored));
    }
    checkpoint(taskId: string, executionId?: string): TaskCheckpoint | undefined {
        const row = this.db.prepare('SELECT body FROM task_checkpoints WHERE task_id=? AND execution_id=? ORDER BY version DESC LIMIT 1').get(taskId,executionId||this.task(taskId).executionId!); return row ? JSON.parse(row.body as string) : undefined;
    }
    putCheckpoint(checkpoint: TaskCheckpoint, expectedId?: string): void {
        this.transaction(() => {
            const head = this.checkpoint(checkpoint.taskId);
            if (head?.id !== expectedId || checkpoint.version !== (head?.version || 0) + 1) throw new Error('Task summary changed during preparation.');
            const history = this.messageRecords(checkpoint.taskId).filter(message => !message.localOnly); const index = history.findIndex(message => message.id === checkpoint.throughMessageId);
            if (index < 0 || historyDigest(history.slice(0, index + 1)) !== checkpoint.sourceHash) throw new Error('Task history changed during summary preparation.');
            this.db.prepare('INSERT INTO task_checkpoints VALUES(?,?,?,?,?)').run(checkpoint.id, checkpoint.taskId, checkpoint.version, this.task(checkpoint.taskId).executionId!, JSON.stringify(checkpoint));
        });
    }
    runs(taskId: string, executionId?: string): Run[] { return this.scope('runs', taskId, executionId); }
    pendingRuns(): Run[] { return this.db.prepare("SELECT body FROM runs WHERE state='awaiting_approval'").all().map(row => JSON.parse(row.body as string)); }
    run(id: string): Run { return this.get('runs', id); }
    putRun(run: Run): void { run.executionId ||= this.task(run.taskId).executionId; this.db.prepare('INSERT INTO runs VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET state=excluded.state,body=excluded.body').run(run.id, run.taskId, run.state, JSON.stringify(run)); }
    private hydrateAction(action: Action & { resultRef?: string }): Action { if (action.result !== undefined) throw new Error('Unsupported task action format. Only referenced tool results are supported.'); return action.resultRef ? { ...action, result: this.result(action.taskId, action.resultRef).text } : action; }
    actionRecords(runId: string): Action[] {
        const records = this.list<Action>('actions', 'run_id', runId);
        if (records.some(action => action.result !== undefined)) throw new Error('Unsupported task action format. Only referenced tool results are supported.');
        return records;
    }
    actions(runId: string): Action[] { return this.actionRecords(runId).map(action => this.hydrateAction(action)); }
    action(id: string): Action { return this.hydrateAction(this.get('actions', id)); }
    putAction(action: Action): void {
        const { result, ...rest } = action; const stored = result !== undefined ? { ...rest, resultRef: this.storeResult(action.taskId, result) } : rest;
        this.db.prepare('INSERT INTO actions VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body').run(action.id, action.runId, JSON.stringify(stored));
    }
    approvals(actionId: string): Approval[] { return this.list('approvals', 'action_id', actionId); }
    interaction(id: string): InteractionRequest { return this.get('interactions', id); }
    interactions(taskId: string, executionId?: string): InteractionRequest[] { return this.scope('interactions', taskId, executionId); }
    putInteraction(request: InteractionRequest): void { request.executionId ||= this.task(request.taskId).executionId; this.db.prepare('INSERT INTO interactions VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body').run(request.id, request.taskId, request.key, JSON.stringify(request)); }
    putApproval(approval: Approval): void { this.db.prepare('INSERT INTO approvals VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body').run(approval.id, approval.actionId, JSON.stringify(approval)); }
    event(taskId: string, runId: string | undefined, type: string, data: Record<string, unknown> = {}): void {
        this.db.prepare('INSERT INTO events(task_id,run_id,type,data,created_at,execution_id) VALUES(?,?,?,?,?,?)').run(taskId, runId || null, type, JSON.stringify(data), Date.now(), runId ? this.run(runId).executionId! : this.task(taskId).executionId!);
    }
    modelUsage(taskId: string, executionId?: string): import('../../../common/task-service').TaskModelUsage {
        const row = this.db.prepare("SELECT count(*) AS calls, coalesce(sum(json_extract(data,'$.inputTokens')),0) AS inputTokens, coalesce(sum(json_extract(data,'$.cachedInputTokens')),0) AS cachedInputTokens, coalesce(sum(json_extract(data,'$.outputTokens')),0) AS outputTokens FROM events WHERE task_id=? AND execution_id=? AND type='model.usage'").get(taskId, executionId || this.task(taskId).executionId!)!;
        return { calls: Number(row.calls), inputTokens: Number(row.inputTokens), cachedInputTokens: Number(row.cachedInputTokens), outputTokens: Number(row.outputTokens) };
    }
    timings(taskId: string, executionId?: string): import('../../../common/task-service').TaskTimingSummary[] {
        return this.db.prepare("SELECT json_extract(data,'$.stage') AS stage, count(*) AS count, sum(json_extract(data,'$.durationMs')) AS totalMs, max(json_extract(data,'$.durationMs')) AS maxMs FROM events WHERE task_id=? AND execution_id=? AND type='performance.span' GROUP BY json_extract(data,'$.stage') ORDER BY totalMs DESC").all(taskId, executionId || this.task(taskId).executionId!).map(row => ({ stage: String(row.stage), count: Number(row.count), totalMs: Number(row.totalMs), maxMs: Number(row.maxMs) }));
    }
    events(taskId: string, executionId?: string): TaskEvent[] {
        return this.db.prepare('SELECT * FROM (SELECT * FROM events WHERE task_id=? AND execution_id=? ORDER BY id DESC LIMIT 100) ORDER BY id').all(taskId,executionId||this.task(taskId).executionId!).map(row => ({ id: row.id as number, taskId, runId: row.run_id as string | undefined, type: row.type as string, data: JSON.parse(row.data as string), createdAt: row.created_at as number }));
    }
    recover(): void {
        this.transaction(() => {
            const reservations=this.db.prepare("SELECT body FROM task_executions WHERE json_extract(body,'$.context.state')='running' AND NOT EXISTS(SELECT 1 FROM runs WHERE json_extract(runs.body,'$.executionId')=task_executions.id AND runs.state IN ('running','awaiting_approval'))").all().map(row=>JSON.parse(String(row.body)) as TaskExecution);
            for(const execution of reservations){if(execution.ownerId&&this.db.prepare('SELECT key FROM runtime_leases WHERE key=? AND owner=? AND expires_at>?').get(`runtime:${execution.ownerId}`,execution.ownerId,Date.now()))continue;const task=this.task(execution.taskId);if(task.executionId===execution.id){task.state='interrupted';task.updatedAt=Date.now();this.putTask(task);}}
            const runs = this.db.prepare("SELECT body FROM runs WHERE state='running'").all().map(row => JSON.parse(row.body as string) as Run);
            for (const run of runs) {
                if(run.ownerId && this.db.prepare('SELECT key FROM runtime_leases WHERE key=? AND owner=? AND expires_at>?').get(`runtime:${run.ownerId}`,run.ownerId,Date.now())) continue;
                run.state = 'interrupted'; run.error = 'The application stopped during this run. Review and continue explicitly.'; run.updatedAt = Date.now(); this.putRun(run);
                const task = this.task(run.taskId); task.state = isTaskClosed(task) ? 'completed' : 'interrupted'; this.putTask(task);
                for (const request of this.interactions(task.id).filter(item => item.runId === run.id && item.state === 'pending')) { request.state = 'invalidated'; request.resolvedAt = Date.now(); this.putInteraction(request); }
                for (const action of this.actions(run.id)) {
                    if (['requested', 'running', 'awaiting_approval'].includes(action.state)) {
                        action.state = 'interrupted'; action.updatedAt = Date.now(); action.error = 'Execution interrupted; not retried automatically.'; this.putAction(action);
                        for (const approval of this.approvals(action.id).filter(item => item.state === 'pending')) { approval.state = 'revoked'; this.putApproval(approval); }
                    }
                    if (run.kind === 'model' && !this.messages(task.id).some(message => message.callId === action.callId && message.role === 'tool')) this.putMessage({ id: `result:${action.id}`, taskId: task.id, runId: run.id, role: 'tool', callId: action.callId, text: JSON.stringify({ error: action.error || 'Execution interrupted.' }), createdAt: Date.now() });
                }
                this.event(task.id, run.id, 'run.interrupted');
            }
        });
    }
}

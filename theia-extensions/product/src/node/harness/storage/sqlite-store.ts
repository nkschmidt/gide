import { ActionJournal } from '../core/action-journal';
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
    /** One stable chronological cursor across chat messages, tool cards and interactions. */
    historyPage(taskId:string,executionId:string|undefined,request:import('../../../common/task-service').TaskHistoryRequest):import('../../../common/task-service').TaskHistorySlice {
        const execution=executionId||this.task(taskId).executionId!;
        if(!request||!Number.isInteger(request.limit)||request.limit<1||request.limit>100||Object.keys(request).some(key=>!['limit','before'].includes(key)))throw Error('History page size must be between 1 and 100.');
        let cursor:{taskId:string;execution:string;time:number;rank:number;sequence:number}|undefined;
        if(request.before!==undefined){try{if(typeof request.before!=='string'||request.before.length>2000)throw Error();cursor=JSON.parse(Buffer.from(request.before,'base64url').toString('utf8'));if(!cursor||cursor.taskId!==taskId||cursor.execution!==execution||!Number.isSafeInteger(cursor.time)||!Number.isInteger(cursor.rank)||cursor.rank<0||cursor.rank>2||!Number.isSafeInteger(cursor.sequence)||cursor.sequence<1)throw Error();}catch{throw Error('Invalid history cursor for this task execution.');}}
        const query=`WITH timeline AS (
            SELECT id,body,json_extract(body,'$.createdAt') AS time,0 AS rank,rowid AS sequence FROM messages WHERE task_id=? AND json_extract(body,'$.executionId')=? AND json_extract(body,'$.role')!='tool' AND COALESCE(json_extract(body,'$.providerOnly'),0)=0 AND length(COALESCE(json_extract(body,'$.text'),''))>0
            UNION ALL
            SELECT a.id,a.body,json_extract(a.body,'$.createdAt') AS time,1 AS rank,a.rowid AS sequence FROM actions a JOIN runs r ON r.id=a.run_id WHERE r.task_id=? AND json_extract(r.body,'$.executionId')=? AND COALESCE(json_extract(a.body,'$.handlerTool'),json_extract(a.body,'$.tool')) NOT IN ('workflow_ready','workflow_report','workflow_revise','workflow_route') AND NOT EXISTS(SELECT 1 FROM interactions i WHERE i.task_id=r.task_id AND json_extract(i.body,'$.actionId')=a.id AND json_extract(i.body,'$.kind') IN ('question','workflow_selection','workflow_tools','tool_proposal'))
            UNION ALL
            SELECT id,body,json_extract(body,'$.createdAt') AS time,2 AS rank,rowid AS sequence FROM interactions WHERE task_id=? AND json_extract(body,'$.executionId')=? AND json_extract(body,'$.kind') IN ('question','workflow_selection','workflow_tools','workflow_approval','tool_proposal')
        ) SELECT * FROM timeline ${cursor?'WHERE (time,rank,sequence)<(?,?,?)':''} ORDER BY time DESC,rank DESC,sequence DESC LIMIT ?`;
        const rows=this.db.prepare(query).all(taskId,execution,taskId,execution,taskId,execution,...(cursor?[cursor.time,cursor.rank,cursor.sequence]:[]),request.limit+1),hasMore=rows.length>request.limit;
        const selected=rows.slice(0,request.limit).reverse(),messages:Message[]=[],actions:Action[]=[],interactions:InteractionRequest[]=[];
        for(const row of selected){const body=JSON.parse(String(row.body));if(row.rank===0)messages.push(body);else if(row.rank===1)actions.push(this.hydrateAction(body));else interactions.push(body);}
        const actionIds=new Set(actions.map(action=>action.id)),interactionIds=new Set(interactions.map(item=>item.id));
        // Metadata for visible approvals, plus current pending questions even when a review discussion is long.
        for(const row of this.db.prepare("SELECT body FROM interactions WHERE task_id=? AND json_extract(body,'$.executionId')=? AND (json_extract(body,'$.kind')='action_approval' OR json_extract(body,'$.state')='pending')").all(taskId,execution)){
            const item=JSON.parse(String(row.body)) as InteractionRequest;
            if(!interactionIds.has(item.id)&&(item.kind==='action_approval'&&!!item.actionId&&actionIds.has(item.actionId)||!request.before&&item.state==='pending')){interactions.push(item);interactionIds.add(item.id);}
            if(!request.before&&item.state==='pending'&&item.actionId&&!actionIds.has(item.actionId)){const action=this.action(item.actionId);if(action.taskId===taskId&&this.run(action.runId).executionId===execution){actions.push(action);actionIds.add(action.id);}}
        }
        // The current queue must not disappear behind a page boundary. Historical pages remain bounded.
        const currentActions=this.db.prepare("SELECT a.body FROM actions a JOIN runs r ON r.id=a.run_id WHERE r.task_id=? AND json_extract(r.body,'$.executionId')=? AND json_extract(a.body,'$.state') IN ('requested','preparing','running')").all(taskId,execution).map(row=>this.hydrateAction(JSON.parse(String(row.body))));
        if(!request.before)for(const action of currentActions)if(!actionIds.has(action.id)){actions.push(action);actionIds.add(action.id);}
        const oldest=selected[0];
        return{messages,actions,interactions,queuedActionIds:currentActions.filter(action=>action.state==='requested').map(action=>action.id),pendingInteractionIds:this.db.prepare("SELECT id FROM interactions WHERE task_id=? AND json_extract(body,'$.executionId')=? AND json_extract(body,'$.state')='pending'").all(taskId,execution).map(row=>String(row.id)),history:{limit:request.limit,hasMore,...(hasMore&&oldest?{nextBefore:Buffer.from(JSON.stringify({taskId,execution,time:oldest.time,rank:oldest.rank,sequence:oldest.sequence})).toString('base64url')}:{})}};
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
    contextUsage(taskId: string, executionId?: string): import('../../../common/task-service').TaskContextUsage {
        const execution = executionId || this.task(taskId).executionId!;
        const rows = this.db.prepare("SELECT json_extract(data,'$.metric') AS metric, count(*) AS count, sum(CASE WHEN json_extract(data,'$.decision')='reused' THEN 1 ELSE 0 END) AS reused, coalesce(sum(json_extract(data,'$.savedTokens')),0) AS saved FROM events WHERE task_id=? AND execution_id=? AND type='performance.metric' GROUP BY json_extract(data,'$.metric')").all(taskId, execution);
        const prepared = rows.find(row => row.metric === 'context.prepared'), compacted = rows.find(row => row.metric === 'context.compaction');
        const last = (metric: string) => {
            const row = this.db.prepare("SELECT data FROM events WHERE task_id=? AND execution_id=? AND type='performance.metric' AND json_extract(data,'$.metric')=? ORDER BY id DESC LIMIT 1").get(taskId, execution, metric);
            return row ? JSON.parse(String(row.data)) : undefined;
        };
        const current = last('context.prepared'), compaction = last('context.compaction'), components = last('context.components'), transport = last('provider.transport');
        const batches = this.db.prepare("SELECT count(*) AS responses, coalesce(sum(CASE WHEN json_extract(data,'$.calls')>1 THEN 1 ELSE 0 END),0) AS multi, coalesce(sum(json_extract(data,'$.calls')),0) AS calls FROM events WHERE task_id=? AND execution_id=? AND type='performance.metric' AND json_extract(data,'$.metric')='model.batch'").get(taskId,execution)!;
        const background = this.db.prepare("SELECT coalesce(sum(CASE WHEN json_extract(data,'$.decision')='committed' THEN 1 ELSE 0 END),0) AS committed, coalesce(sum(CASE WHEN json_extract(data,'$.decision')='discarded' THEN 1 ELSE 0 END),0) AS discarded FROM events WHERE task_id=? AND execution_id=? AND type='performance.metric' AND json_extract(data,'$.metric')='context.background'").get(taskId,execution)!;
        return { ...(components?{components:{stableTokens:components.stableTokens,currentTokens:components.currentTokens,toolTokens:components.toolTokens}}:{}), ...(transport?{transport:{mode:transport.mode,inputItems:transport.inputItems,sentItems:transport.sentItems,continuation:transport.continuation}}:{}), ...(Number(batches.responses)?{batches:{responses:Number(batches.responses),multiCallResponses:Number(batches.multi),calls:Number(batches.calls)}}:{}), ...(Number(background.committed)+Number(background.discarded)?{background:{committed:Number(background.committed),discarded:Number(background.discarded)}}:{}), preparations: Number(prepared?.count || 0), reused: Number(prepared?.reused || 0), compactions: Number(compacted?.count || 0), savedTokens: Number(compacted?.saved || 0),
            ...(current ? { last: { decision: current.decision, reason: current.reason, afterTokens: current.afterTokens, capacityTokens: current.capacityTokens, fixedTokens: current.fixedTokens, headroomTokens: current.headroomTokens, triggerTokens: current.triggerTokens, targetTokens: current.targetTokens, checkpointVersion: current.checkpointVersion } } : {}),
            ...(compaction ? { lastCompaction: { reason: compaction.reason, beforeTokens: compaction.beforeTokens, afterTokens: compaction.afterTokens, savedTokens: compaction.savedTokens } } : {}) };
    }
    localInferenceUsage(taskId:string,executionId?:string):import('../../../common/task-service').TaskLocalInferenceUsage {
        const execution=executionId||this.task(taskId).executionId!;
        const models=this.db.prepare("SELECT data->>'$.model' AS model,count(*) AS requests,sum(CASE WHEN data->>'$.status'!='succeeded' THEN 1 ELSE 0 END) AS failures,coalesce(sum(data->>'$.inputTokens'),0) AS inputTokens,coalesce(sum(data->>'$.outputTokens'),0) AS outputTokens,coalesce(sum(data->>'$.generationMs'),0) AS generationMs FROM events WHERE task_id=? AND execution_id=? AND type='performance.metric' AND data->>'$.metric'='local.inference' GROUP BY data->>'$.model'").all(taskId,execution).map(row=>({id:String(row.model),requests:Number(row.requests),failures:Number(row.failures),inputTokens:Number(row.inputTokens),outputTokens:Number(row.outputTokens),generationMs:Number(row.generationMs)}));
        const cache=this.db.prepare("SELECT coalesce(sum(CASE WHEN data->>'$.decision'='hit' THEN 1 ELSE 0 END),0) AS hits,coalesce(sum(CASE WHEN data->>'$.decision'='joined' THEN 1 ELSE 0 END),0) AS joined FROM events WHERE task_id=? AND execution_id=? AND type='performance.metric' AND data->>'$.metric'='local.cache'").get(taskId,execution)!;
        const retries=this.db.prepare("SELECT count(*) AS retries FROM events WHERE task_id=? AND execution_id=? AND type='performance.metric' AND data->>'$.metric'='local.retry'").get(taskId,execution)!;
        const rejected=this.db.prepare("SELECT data->>'$.reason' reason,count(*) AS count FROM events WHERE task_id=? AND execution_id=? AND type='performance.metric' AND data->>'$.metric'='local.validation' GROUP BY data->>'$.reason'").all(taskId,execution).map(row=>({reason:String(row.reason),count:Number(row.count)}));
        return{rejected,requests:models.reduce((n,m)=>n+m.requests,0),failures:models.reduce((n,m)=>n+m.failures,0),cacheHits:Number(cache.hits),coalesced:Number(cache.joined),retries:Number(retries.retries),models};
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
                new ActionJournal(this).interrupt(run);
                this.event(task.id, run.id, 'run.interrupted');
            }
        });
    }
}

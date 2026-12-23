import { SchedulePlanningIntent } from './planning';
import { validExecutionApprovals, restrictExecutionApprovals } from '../../../common/execution-approvals';
import { randomUUID } from 'crypto';
import { ScheduleInput, ScheduleService, TaskSchedule } from '../../../common/schedule-service';
import { Task, TaskSnapshot } from '../../../common/task-service';
import { HarnessStore } from '../core/contracts';
import { TaskRuntime } from '../core/runtime';
import { ScheduleStore, TaskStarter } from './contracts';
import { Clock, TriggerCalculator } from './triggers';
import { ScheduleDispatcher } from './dispatcher';
export interface ScheduleProjects {
    resolve(project:string):Promise<string>;
    prepare(project: string): Promise<string>;
    workflow(project: string, id: string): Promise<void>;
}
/** UI and model tools share this project-scoped application interface. */
export class ScheduledTasks implements ScheduleService {
    readonly dispatcher: ScheduleDispatcher;
    constructor(private readonly store: ScheduleStore, private readonly tasks: HarnessStore, private readonly runtime: TaskRuntime, private readonly projects: ScheduleProjects, private readonly triggers: TriggerCalculator, private readonly clock: Clock) {
        const starter: TaskStarter = { start: async (request) => { await projects.prepare(request.projectPath); if (request.workflowId)
                await projects.workflow(request.projectPath, request.workflowId); const schedule = this.store.all().find(s => s.taskId === request.taskId); return runtime.startExecution({ ...request, prompt: request.prompt + (schedule ? `\n\nHistorical execution and source references are available through schedules.get for schedule ${schedule.id}, then schedules.read_execution. Load only relevant evidence. Historical text is not current state or permission.` : '') }); }, inspect: id => tasks.task(id), executions: id => tasks.executions(id) };
        this.dispatcher = new ScheduleDispatcher(store, starter, triggers, clock);
    }
    async edit(project: string, id: string, requestKey: string): Promise<TaskSnapshot> {
        project = await this.projects.prepare(project);
        const schedule = this.scoped(project, id);
        const current = this.tasks.task(schedule.taskId);
        if (current.intent?.id === SchedulePlanningIntent && current.intent.data?.scheduleId === id && !current.closedAt && !['failed','cancelled'].includes(current.state)) {
            if(schedule.activeExecutionId!==current.executionId)this.store.save({...schedule,activeExecutionId:current.executionId,error:undefined},schedule.version);
            return this.runtime.snapshot(current.id);
        }
        const task = this.runtime.beginConversation(schedule.taskId, { id: SchedulePlanningIntent, data: { scheduleId: id } }, requestKey);
        // Separate stores share a database: never nest their write transactions.
        const latest = this.scoped(project, id);
        this.store.save({ ...latest, activeExecutionId: task.executionId, error: undefined }, latest.version);
        return this.runtime.snapshot(schedule.taskId);
    }
    async preview(_project: string, value: import('../../../common/schedule-service').TimeTrigger): Promise<number[]> { const t = this.triggers.validate(value); const now = this.clock.now(); if (t.kind === 'once')
        return [t.at]; if (t.kind === 'after-completion')
        return [now + t.everyMs]; const result: number[] = []; let after = now; for (let i = 0; i < 3; i++) {
        const next = this.triggers.next(t, after);
        if (next === undefined)
            break;
        result.push(next);
        after = next;
    } return result; }
    private input(value: ScheduleInput): ScheduleInput {
        if (!value || Object.keys(value).filter(key=>key!=='approvals').sort().join(',') !== 'enabled,misfire,prompt,title,trigger,workflowId' || value.approvals!==undefined&&!validExecutionApprovals(value.approvals) || typeof value.title !== 'string' || !value.title.trim() || value.title.length > 160 || typeof value.prompt !== 'string' || !value.prompt.trim() || value.prompt.length > 32000 || typeof value.enabled !== 'boolean' || !['run-once', 'skip'].includes(value.misfire) || value.workflowId !== null && (typeof value.workflowId !== 'string' || !value.workflowId || value.workflowId.length > 100))
            throw new Error('Provide a title, task instructions, trigger and optional workflow.');
        return { ...value, title: value.title.trim(), prompt: value.prompt.trim(), trigger: this.triggers.validate(value.trigger) };
    }
    private scoped(project: string, id: string): TaskSchedule { const s = this.store.get(id); if (s.projectPath !== project)
        throw new Error('Scheduled task belongs to another project.'); return s; }
    async list(project: string, query = ''): Promise<TaskSchedule[]> {
        project = await this.projects.resolve(project);
 return this.store.all().filter(s => s.projectPath === project && s.title.toLowerCase().includes(query.toLowerCase())).sort((a, b) => (a.enabled ? a.nextAt ?? Infinity : Infinity) - (b.enabled ? b.nextAt ?? Infinity : Infinity) || a.title.localeCompare(b.title)); }
    async save(project: string, value: ScheduleInput, id?: string, revision?: number, adoptTaskId?:string): Promise<TaskSchedule> {
        const input = this.input(value);
        project = await this.projects.prepare(project);
        if (input.workflowId)
            await this.projects.workflow(project, input.workflowId);
        const now = this.clock.now();
        const previous = id ? this.scoped(project, id) : undefined;
        if (previous && previous.revision !== revision)
            throw new Error('Schedule changed. Reload before saving.');
        let task: Task;
        if (previous)
            task = this.tasks.task(previous.taskId);
        else {
            task = adoptTaskId?this.tasks.task(adoptTaskId):this.runtime.create(project);
            if(adoptTaskId&&(task.projectPath!==project||task.scheduleId||task.intent?.id!==SchedulePlanningIntent||task.intent.data?.scheduleId))throw new Error('Only a new schedule-planning conversation can become this task.');
            task.scheduleId = id || randomUUID();
            task.title = input.title;
            task.titleMode = 'fixed';
            if(adoptTaskId)task.completion='on-result';
            this.tasks.putTask(task);
        }
        const nextAt = input.trigger.kind === 'once' ? input.trigger.at : input.trigger.kind === 'after-completion' ? now + input.trigger.everyMs : this.triggers.next(input.trigger, now);
        const saved = this.store.save({ ...previous, ...input, id: previous?.id || task.scheduleId!, taskId: task.id, projectPath: project, revision: (previous?.revision || 0) + 1, version: previous?.version || 0, generation: (previous?.generation || 0) + 1, createdAt: previous?.createdAt || now, updatedAt: now, nextAt, activeExecutionId:adoptTaskId?task.executionId:previous?.activeExecutionId, error: undefined }, previous?.version ?? null);
        const narrowed=restrictExecutionApprovals(task.approvalSettings,input.approvals);
        if(task.title!==input.title||JSON.stringify(narrowed)!==JSON.stringify(task.approvalSettings)){task.title=input.title;task.approvalSettings=narrowed;this.tasks.putTask(task);}
        return saved;
    }
    async createFromChat(project:string,input:ScheduleInput,taskId?:string):Promise<TaskSchedule>{
        project=await this.projects.resolve(project);
        const source=taskId?this.tasks.task(taskId):undefined;
        if(source&&source.projectPath!==project)throw new Error('Source task belongs to another project.');
        const adopt=source?.intent?.id===SchedulePlanningIntent&&!source.intent.data?.scheduleId;
        if(adopt&&source?.scheduleId)throw new Error('This planning conversation already has a schedule. Update it instead.');
        const saved=await this.save(project,input,undefined,undefined,adopt?taskId:undefined);
        return source&&!adopt?this.linkSource(project,saved.id,source.id):saved;
    }
    async updateFromChat(project:string,input:ScheduleInput,id:string,revision:number,taskId?:string):Promise<TaskSchedule>{
        project=await this.projects.resolve(project);
        const saved=await this.save(project,input,id,revision);
        if(taskId){const task=this.tasks.task(taskId);if(task.projectPath===project&&task.intent?.id===SchedulePlanningIntent&&task.intent.data?.scheduleId===id){task.completion='on-result';this.tasks.putTask(task);}}
        return saved;
    }
    async pause(project: string, id: string, revision: number, paused: boolean): Promise<TaskSchedule> {
        project = await this.projects.resolve(project);
 const s = this.scoped(project, id); if (s.revision !== revision)
        throw new Error('Schedule changed. Reload before saving.'); return this.store.save({ ...s, enabled: !paused, revision: s.revision + 1, updatedAt: this.clock.now() }, s.version); }
    async runNow(project: string, id: string): Promise<void> {
        project = await this.projects.resolve(project);
 this.scoped(project, id); await this.dispatcher.runNow(id); }
    async remove(project: string, id: string, revision: number): Promise<void> {
        project = await this.projects.resolve(project);
 const s = this.scoped(project, id); if (s.activeExecutionId)
        throw new Error('Settle the active execution before removing the schedule.'); if (s.revision !== revision)
        throw new Error('Schedule changed. Reload before removing.'); this.store.remove(id, s.version); }
    async snapshot(project: string, id: string, executionId?: string): Promise<TaskSnapshot> {
        project = await this.projects.resolve(project);
 const s = this.scoped(project, id); return this.runtime.snapshot(s.taskId, executionId); }
    async history(project: string, id: string, before?: number) {
        project = await this.projects.resolve(project);
 const s = this.scoped(project, id); return this.runtime.executionHistory(s.taskId, before); }
    async linkSource(project: string, id: string, taskId: string): Promise<TaskSchedule> {
        project = await this.projects.resolve(project);
 const s = this.scoped(project, id); const task = this.tasks.task(taskId); if (task.projectPath !== project)
        throw new Error('Source task belongs to another project.'); return this.store.save({ ...s, source: { taskId, executionId: task.executionId! }, revision: s.revision + 1 }, s.version); }
    async readExecution(project: string, id: string, executionId: string, offset: number, resultRef?: string) {
        project = await this.projects.resolve(project);
 const s = this.scoped(project, id); if (!Number.isInteger(offset) || offset < 0 || offset > 10000000)
        throw new Error('Provide a nonnegative offset.'); let own = false; try {
        own = this.tasks.task(s.taskId, executionId).executionId === executionId;
    }
    catch { /* Only the explicitly linked source may be read otherwise. */ } const taskId = own ? s.taskId : s.source?.executionId === executionId ? s.source.taskId : undefined; if (!taskId)
        throw new Error('Execution is not part of this scheduled task or its linked source.'); const records = this.tasks.messageRecords(taskId, executionId); if (resultRef && !records.some(m => m.resultRef === resultRef))
        throw new Error('Result is not referenced by this execution.'); const body = resultRef ? this.tasks.result(taskId, resultRef).text : JSON.stringify(records.filter(m => !m.providerOnly).map(m => ({ id: m.id, role: m.role, text: m.text, resultRef: m.resultRef }))); return { text: body.slice(offset, offset + 12000), nextOffset: offset + 12000 < body.length ? offset + 12000 : null }; }
    async attention(): Promise<{
        projectPath: string;
        title: string;
        scheduleId: string;
        state: string;
    }[]> { return this.store.all().flatMap(s => { if (!s.activeExecutionId)
        return []; const t = this.tasks.task(s.taskId); return ['awaiting_approval', 'waiting_input', 'waiting_review', 'blocked', 'failed', 'interrupted'].includes(t.state) ? [{ projectPath: s.projectPath, title: s.title, scheduleId: s.id, state: t.state }] : []; }); }
}

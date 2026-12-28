import { ToolContext } from './core/contracts';
import { EnvironmentSnapshot } from '../../common/environment-service';
import { EnvironmentResolver, currentEnvironment } from '../environments/execution-environment';
import { ToolJob, ToolPlan } from '../../common/project-tool-service';
import { ExecutorRegistry } from './core/execution';
import { ExecutionHandle, ToolExecutions } from './core/tool-executions';
import { ProjectToolRepository } from './storage/project-tools';
import { ExecutionStore } from './storage/executions';
import { projectMutations } from './storage/mutation-queue';
import { SafeToolError } from './modules/file-tools';
/** Adapter preparation and resource scheduling; lifecycle, records and cancellation belong to the core. */
export class ToolExecutionService {
    readonly lifecycle: ToolExecutions;
    private stopping = false;
    private readonly resources = new Map<string, { project: string; resource: string }>();
    constructor(readonly repository: ProjectToolRepository, readonly executors: ExecutorRegistry, readonly store: ExecutionStore, private readonly environments?: EnvironmentResolver, private readonly contexts: (context: ToolContext) => ToolContext = context => context) { this.lifecycle = new ToolExecutions(store); }
    onStart(): void { this.store.open(); }
    async onStop(): Promise<void> { this.stopping = true; await this.lifecycle.stop(); }
    async plan(project: string, id: string, method?: string, inputs: Record<string, unknown> = {}, environment?: EnvironmentSnapshot, context?: ToolContext): Promise<ToolPlan> {
        project = await this.repository.project(project);
        if (environment && this.environments && (await this.environments.repository.snapshot(project,environment.id)).revision !== environment.revision) throw new SafeToolError('Environment changed. Prepare the launch again.');
        const saved = await this.repository.executable(project, id, method);
        const adapter = this.executors.get(saved.tool.implementation.executor); const inputSchema = adapter.inputSchemaFor?.(saved.tool) || adapter.inputSchema;
        if (!inputs || typeof inputs !== 'object' || Array.isArray(inputs) || (!inputSchema && Object.keys(inputs).length)) throw new SafeToolError('Invalid runtime inputs for this tool.');
        const effective = this.contexts({ ...context, projectPath: project, signal: context?.signal || AbortSignal.timeout(30000) });
        const target = await adapter.prepare(saved.tool, effective, inputs);
        return { ...saved, project, ...(context?.taskId ? { scope: { taskId: context.taskId, ...(context.taskExecutionId ? { taskExecutionId: context.taskExecutionId } : {}) } } : {}), ...(environment ? { environment } : {}), ...(Object.keys(inputs).length ? { inputs: { ...inputs } } : {}), ...target };
    }
    async start(plan: ToolPlan): Promise<ToolJob> { return (await this.launch(plan)).job; }
    async run(plan: ToolPlan, signal: AbortSignal, taskId?: string, executionId?: string): Promise<ToolJob> { signal.throwIfAborted(); return (await this.launch(plan, taskId, signal, executionId)).done; }
    async jobs(project: string, taskId?: string, taskExecutionId?:string): Promise<ToolJob[]> { return this.lifecycle.list(await this.repository.project(project), taskId,taskExecutionId); }
    async job(project: string, id: string): Promise<ToolJob | undefined> { return this.lifecycle.get(await this.repository.project(project), id); }
    async cancel(project: string, id: string): Promise<void> { this.lifecycle.cancel(await this.repository.project(project), id); }
    private async launch(plan: ToolPlan, taskId?: string, signal = new AbortController().signal, executionId?: string): Promise<{ job: ToolJob; done: Promise<ToolJob> }> {
        const adapter = this.executors.get(plan.tool.implementation.executor); const resource = adapter.resourceKey(plan);
        return projectMutations.run(`tool-launch:${resource}`, async () => {
            signal.throwIfAborted();
            if (plan.scope && taskId !== plan.scope.taskId) throw new SafeToolError('Tool plan belongs to another task.');
            const scope = this.contexts({ projectPath: plan.project, signal, ...plan.scope, workspaceMode: plan.scope ? 'task' : 'project' });
            const current = await this.plan(plan.project, plan.tool.id, plan.method, plan.inputs, plan.environment, plan.scope ? scope : undefined); signal.throwIfAborted();
            if (this.stopping) throw new SafeToolError('The application is stopping. Nothing was run.');
            if (JSON.stringify(current) !== JSON.stringify(plan)) throw new SafeToolError('Tool, source, executable, environment or repository changed after review. Review the new run request.');
            if ([...this.resources.values()].some(entry => entry.resource === resource)) throw new SafeToolError('A tool is already running in this workspace. Stop it or wait.');
            const parent = executionId ? this.lifecycle.handle(plan.project, executionId) : undefined;
            const key = `${plan.project}:${resource}`; this.resources.set(key, { project: plan.project, resource });
            let id = executionId; let started!: () => void; const ready = new Promise<void>(resolve => started = resolve);
            const perform = async (handle: ExecutionHandle) => {
                id = handle.id;
                handle.update({ environment: plan.environment, tool: plan.tool, toolName: plan.functionName, executor: adapter.id, method: plan.method, inputs: plan.inputs, sourceBefore: typeof plan.binding.source === 'string' ? plan.binding.source : undefined }); started();
                let bytes = 0; const limit = Math.min(262144, Math.max(1024, adapter.outputLimit(plan)));
                try {
                    const result = await adapter.execute(plan, { ...scope, projectPath: plan.project, signal: handle.signal, taskId, executionId: handle.id, execution: handle }, {
                        output: chunk => { const kept = chunk.subarray(0, Math.max(0, limit - bytes)); bytes += kept.length; handle.output(kept); if (kept.length < chunk.length) handle.update({ truncated: true }); },
                        stopping: () => handle.update({ state: 'cancelling' })
                    }); handle.update(result);
                } catch (error) { handle.update({ state: handle.signal.aborted ? 'cancelled' : 'failed', error: error instanceof SafeToolError ? error.message : 'Executor could not complete the run.' }); }
            };
            const operation = (handle: ExecutionHandle) => plan.environment && this.environments && currentEnvironment()?.snapshot.revision !== plan.environment.revision ? this.environments.run(plan.project, plan.environment, handle.signal, () => perform(handle)) : perform(handle);
            const work = parent ? operation(parent) : this.lifecycle.run({ project: plan.project, taskId, toolName: plan.functionName, method: plan.method }, signal, operation);
            const done = work.catch(error => { if (!id) throw error; }).then(() => this.lifecycle.get(plan.project, id!)!).finally(() => this.resources.delete(key));
            await Promise.race([ready, done]);
            return { job: { ...this.lifecycle.get(plan.project, id!)! }, done };
        });
    }
}

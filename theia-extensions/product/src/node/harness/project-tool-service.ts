import { methodRef } from '../../common/tool-methods';
import { ToolDefinitionSource, ToolAccessSettingsStore } from './core/tool-definitions';
import { EnvironmentResolver } from '../environments/execution-environment';
import { governedDataDirectory } from '../data-directory';
import { MethodsImplementation } from './implementations/methods';
import { scopeAccess } from './core/tool-access';
import { ImplementationRegistry } from './core/implementations';
import { HandlerImplementation } from './implementations/handler';
import { ProcessImplementation } from './implementations/process';
import { dirname, join } from 'path';
import { ProjectToolService, ProjectTool, ToolPlan, ToolJob, ProjectToolCatalog, SavedTool } from '../../common/project-tool-service';
import { ToolContext, ToolRegistration, ToolRegistry } from './core/contracts';
import { ExecutorRegistry } from './core/execution';
import { ProjectToolRepository } from './storage/project-tools';
import { ExecutionStore } from './storage/executions';
import { ToolPolicies } from './storage/tool-policies';
import { ToolExecutionService } from './execution-service';
import { TypeScriptHandlerExecutor } from './executors/typescript-handler';
import { LocalProcessExecutor } from './executors/local-process';
import { SafeToolError } from './modules/file-tools';
export class ProjectTools implements ProjectToolService {
    readonly repository: ProjectToolRepository;
    readonly implementations = new ImplementationRegistry();
    readonly executions: ToolExecutionService;
    readonly executors: ExecutorRegistry;
    constructor(private readonly registry: ToolRegistry, private readonly policies: ToolPolicies, file = governedDataDirectory('runtime', 'executions.sqlite'), executors?: ExecutorRegistry, private readonly environments?: EnvironmentResolver, catalog?: { definitions?: ToolDefinitionSource; accessSettings?: ToolAccessSettingsStore }) {
        this.executors = executors || new ExecutorRegistry();
        if (!executors) { this.executors.register(new LocalProcessExecutor(join(dirname(file), 'tool-home'))); this.executors.register(new TypeScriptHandlerExecutor(join(dirname(file), 'ts-handler-home'))); }
        this.repository = new ProjectToolRepository(this.implementations, registry, join(dirname(file), 'tool-catalog'), catalog?.definitions, catalog?.accessSettings); this.executions = new ToolExecutionService(this.repository, this.executors, new ExecutionStore(file), environments, context => registry.context(context));
        registry.environments = environments;
        registry.executions = this.executions.lifecycle;
        this.implementations.register(new HandlerImplementation(registry));
        for (const adapter of this.executors.catalog()) this.implementations.register(new ProcessImplementation(adapter, this.executions));
        this.implementations.register(new MethodsImplementation(this.implementations, registry));
        policies.useRepository(this.repository);
        registry.setProjectLoader({ load: project => this.registrations(project), revision: project => this.repository.revision(project) });
    }
    onStart(): void { this.executions.onStart(); }
    onStop(): Promise<void> { return this.executions.onStop(); }
    close(): void { this.executions.store.close(); }
    private async registrations(project: string): Promise<ToolRegistration[]> {
        const result = await this.repository.list(project);
        if (result.errors.length) throw new SafeToolError(result.errors.join(' '));
        return result.tools.map(saved => this.implementations.get(saved.tool.implementation.executor).registration(saved));
    }
    async list(project: string): Promise<ProjectToolCatalog> {
        const result = await this.repository.list(project); return { ...result, implementations: this.implementations.choices(), directory: join(this.repository.root, 'tools') };
    }
    async get(project: string, reference: string): Promise<SavedTool> {
        await this.registry.refreshProject(project);
        const ids = [...new Set(this.registry.catalog(project).filter(entry => entry.manifestId === reference || entry.executor.definition.name === reference).map(entry => entry.manifestId).filter((id): id is string => !!id))];
        if (ids.length > 1) throw new SafeToolError('Ambiguous tool reference. Use the canonical ID from tools.list.');
        return this.repository.get(project, ids[0] || reference);
    }
    async save(project: string, tool: ProjectTool, revision: string | null, policyScope: 'project' | 'ide' = 'project'): Promise<SavedTool> {
        const saved = await this.repository.save(project, tool, revision, { approveInstallation: true, policyScope }); project = await this.repository.project(project);
        await this.registry.refreshProject(project); await this.policies.initialize(project); return saved;
    }
    async resetPolicy(project: string, id: string, revision: string): Promise<SavedTool> { const saved = await this.repository.resetPolicy(project, id, revision); await this.registry.refreshProject(await this.repository.project(project)); return saved; }
    async plan(project: string, id: string, method?: string, inputs?: Record<string, unknown>, environment?: string): Promise<ToolPlan> { const saved = await this.repository.executable(project, id, method); if (saved.tool.policy.execute === 'deny') throw new SafeToolError('Execution is disabled by this tool policy.'); if (saved.tool.implementation.executor === 'handler') throw new SafeToolError('Invoke installed handlers through the task runtime with their declared parameters.'); const profiles = this.environments ? (await this.environments.repository.list(project)) : []; if (profiles.length && !environment) throw new SafeToolError('Choose an environment for this run.'); return this.executions.plan(project, id, method, inputs, environment && this.environments ? await this.environments.repository.snapshot(project, environment) : undefined); }
    async start(plan: ToolPlan): Promise<ToolJob> { const saved = await this.repository.executable(plan.project, plan.tool.id, plan.method); if (saved.tool.policy.execute === 'deny') throw new SafeToolError('Execution is disabled by this tool policy.'); return this.executions.start(plan); }
    jobs(project: string): Promise<ToolJob[]> { return this.executions.jobs(project); }
    cancel(project: string, id: string): Promise<void> { return this.executions.cancel(project, id); }
}

export function registerProjectToolManagement(registry: ToolRegistry, tools: ProjectTools): void {
    const available = (context: ToolContext) => context.purpose !== 'repository-analysis';
    const schema = (properties: Record<string, unknown>) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
    const text = { type: 'string' };
    const proposal=(value:unknown)=>{if(typeof value!=='string'||value.length>64000)throw new SafeToolError('Provide the complete tool manifest as a JSON string.');try{return tools.repository.validate(JSON.parse(value));}catch(error){throw new SafeToolError(error instanceof Error?error.message:'Invalid manifest JSON.');}};
    registry.register({ access: scopeAccess({ 'tools-read': 'allow' }, undefined, ['read']), available, definition: { name: 'tools_list', description: 'List IDE-wide installed tools with this project’s effective policies. Each project tool has its own callable functionName and policy. Copy exact method reference values for workflow step access; do not compose IDs from function names. Use tools_get for its saved definition. Missing capabilities can be proposed with tools_propose. No execution.', parameters: schema({}) }, prepare: async () => ({ scope: 'tools-read' }), execute: async (_a, _p, c) => { const result = await tools.list(c.projectPath); return JSON.stringify({ tools: result.tools.map(({ tool, revision, functionName }) => ({ id: tool.id, name: tool.name, description: tool.description.slice(0, 200), executor: tool.implementation.executor, methods: tool.implementation.executor==='methods' ? (tool.implementation.configuration.methods as {id:string;name:string}[]).map(({id,name})=>({id,name,reference:methodRef(tool.id,id)})) : undefined, functionName, revision })), unavailable: result.unavailable.map(item => ({ id: item.id, error: item.error })), errors: result.errors.map(error => error.slice(0, 250)) }); } });
    registry.register({ access: { ...scopeAccess({ 'tools-read': 'allow' }, undefined, ['read']), analyze: (_a, p) => ({category:'tools-read',effects:['read'],resources:p.resources as import('../../common/tool-policy').ResourceOperation[]}) }, available, definition: { name: 'tools_get', description: 'Read an IDE tool definition, methods, implementation bindings, IDE policy defaults, project overrides and effective revision before proposing changes.', parameters: schema({ id: {type:'string',description:'Canonical saved ID or callable functionName from tools.list. Use the returned canonical ID and revision for updates.'} }) }, prepare: async (a, c) => {const saved=await tools.get(c.projectPath,String(a.id));return {scope:'tools-read',saved,resources:[{type:'tool',id:saved.tool.id,change:'read',revision:saved.revision}]};}, execute: async (_a, p) => JSON.stringify(p.saved) });
    registry.register({access:scopeAccess({'tools-read':'allow'}, undefined, ['read']),available,definition:{name:'tools_implementations',description:'Discover installed handler IDs, API versions, execution adapters and configuration schemas for defining tool methods. Metadata only; no installation or execution.',parameters:schema({})},prepare:async()=>({scope:'tools-read'}),execute:async()=>JSON.stringify({implementations:tools.implementations.choices()})});
    registry.register({ access: { ...scopeAccess({ 'tools-proposal': 'allow' }), analyze: (a, p) => ({ category:'tools-proposal', effects:['write'], resources: p.tool ? [{type:'tool',id:(p.tool as ProjectTool).id,change:a.expectedRevision===null?'create':'update',...(typeof a.expectedRevision==='string'?{revision:a.expectedRevision}:{})}] : [] }) }, available, interaction: true, turnControl: true, get definition() { return { name: 'tools_propose', description: 'Propose IDE-wide installation or revision of a tool using a complete JSON manifest string. The user edits and approves/rejects its IDE-wide DEFINITION. Definitions are shared by all projects. The proposed policy is applied only to the current project; other projects inherit IDE defaults. Saving never executes it. The manifest includes its policy and implementation. local-process tools have fixed commands and take a connected repository ID at run time; do not store a repository in the command configuration; handler tools bind an already installed handler ID/API version/settings and inherit its input schema. typescript-handler defines reviewed TypeScript source, inputSchema, timeoutSeconds and outputLimit; export default async function(input, context) where context.repository is {id,root}. It runs in a separate Node process with user filesystem/network permissions, not inside the IDE. Only Node built-in dependencies are supported; use node: imports. Discover the configuration schema using tools.implementations. Code and schema changes require user approval in Tools. Default to Ask for executable code. After save use the returned functionName with its declared parameters. Saving compiles TypeScript without executing it; there is no dependency installer or shell expansion. expectedRevision is null for new tools or the exact tools_get revision for updates. Do not include credentials. Sole tool call in this turn.', parameters: schema({ tool: {type:'string',description:'Complete JSON tool manifest. Inspect tools.get for an example. Use executor methods to define named methods, each with id, name, description and implementation. Root policy keys are methodId--categoryId.'}, expectedRevision: { type: ['string', 'null'] } }) }; }, prepare: async a => {
        if (Object.keys(a).sort().join(',') !== 'expectedRevision,tool' || !(a.expectedRevision === null || (typeof a.expectedRevision === 'string' && /^[a-f0-9]{64}$/.test(a.expectedRevision)))) throw new SafeToolError('Provide a tool and its expected revision (null for creation).');
        return { scope: 'tools-proposal', tool: proposal(a.tool) };
    }, execute: async a => ({ kind: 'tool_proposal', tool: proposal(a.tool), expectedRevision: a.expectedRevision as string | null }), respond: async (request, response, context) => {
        if (!('save' in response) || typeof response.save !== 'boolean') throw new SafeToolError('Approve or reject the tool definition.');
        if (!response.save) return JSON.stringify({ saved: false, reason: 'User rejected the tool proposal.' });
        const tool = tools.repository.validate(response.tool); if (tool.id !== request.tool?.id) throw new SafeToolError('Keep the proposed tool ID when editing.');
        const saved = await tools.save(context.projectPath, tool, request.expectedRevision ?? null);
        return JSON.stringify({ saved: true, ...saved, executed: false });
    } });
    registry.register({ access: scopeAccess({ 'executions-read': 'allow' }, undefined, ['read']), available, definition: { name: 'jobs_list', description: 'List recent executions of any tool in this task. Returns execution IDs, tool/method and current states, without results or inputs.', parameters: schema({}) }, prepare: async () => ({ scope: 'executions-read' }), execute: async (_a, _p, c) => JSON.stringify((await tools.executions.jobs(c.projectPath, c.taskId,c.taskExecutionId)).filter(job => job.taskId === c.taskId).map(job => ({ id: job.id, tool: job.toolName || job.tool?.toolName, method: job.method, state: job.state, startedAt: job.startedAt, finishedAt: job.finishedAt }))) });
    registry.register({ access: scopeAccess({ 'executions-read': 'allow' }, undefined, ['read']), available, definition: { name: 'jobs_get', description: 'Inspect any tool execution in the current task by executionId: status, bounded result excerpt and cancellation state. Native source observations are included where supported. No raw log replay.', parameters: schema({ id: text }) }, prepare: async () => ({ scope: 'executions-read' }), execute: async (a, _p, c) => {
        const job = await tools.executions.job(c.projectPath, String(a.id)); if (!job || job.taskId !== c.taskId || c.taskExecutionId!==undefined && job.taskExecutionId!==c.taskExecutionId) throw new SafeToolError('Job not found in this task.'); const { output, tool, ...metadata } = job;
        let matchesCurrentSource = false; try { matchesCurrentSource = await tools.executors.get(job.executor || job.tool?.implementation.executor || 'handler').matchesCurrentSource?.(job, c) || false; } catch { /* Unverifiable means stale. */ }
        return JSON.stringify({ ...metadata, matchesCurrentSource, dependencyStateVerified: false });
    } });
    registry.register({ access: scopeAccess({ 'executions-read': 'allow' }, undefined, ['execute']), workflowSupport: true, available, definition: { name: 'jobs_cancel', description: 'Stop a running project tool belonging to this task.', parameters: schema({ id: text }) }, prepare: async () => ({ scope: 'executions-read' }), execute: async (a, _p, c) => { const job = await tools.executions.job(c.projectPath, String(a.id)); if (!job || job.taskId !== c.taskId || c.taskExecutionId!==undefined && job.taskExecutionId!==c.taskExecutionId) throw new SafeToolError('Job not found in this task.'); await tools.cancel(c.projectPath, job.id); return JSON.stringify({ cancellationRequested: true, id: job.id }); } });
}

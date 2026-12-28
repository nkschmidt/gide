import { ProjectTaskManagement } from './core/task-management';
import { registerTaskTools } from './modules/task-tools';
import { pathToFileURL } from 'url';
import { GitTaskWorkspaces } from './modules/git-task-workspaces';
import { RepositoryLifecycle, RepositoryLifecycleParticipant } from '../repositories/lifecycle';
import { developmentWorkflowFeature, createDevelopmentResultValidators } from './modules/development-workflow-feature';
import { ChangeSetArtifacts } from './modules/changeset-artifacts';
import { RepositoryResearch, registerResearchBehavior, isResearchActive } from './modules/repository-research';
import { developmentInstructions } from './modules/development-guidance';
import { registerSchedulePlanning } from './scheduling/planning';
import { ScheduledTasks } from './scheduling/service';
import { SqliteSchedules } from './scheduling/sqlite-schedules';
import { CalendarTriggers, SystemClock } from './scheduling/triggers';
import { registerScheduleTools } from './scheduling/tools';
import { TaskLifecycle } from './core/task-lifecycle';
import { ContextMaintenance } from './modules/context-maintenance';
import { TaskContextMemory } from './modules/task-context-memory';
import { GitContextSourceObserver } from './modules/context-source-observer';
import { ProjectMcp } from '../mcp/service';
import { registerMcpTools } from '../mcp/tools';
import { researchDraft, contextCoverage } from './modules/research-draft';
import { ModelProviderRegistry } from './core/model-providers';
import { ProjectModelSettings } from '../providers/project-model-settings';
import { LocalScriptReviewer } from './modules/local-script-review';
import { registerEnvironmentTools } from '../environments/environment-tools';
import { LocalModelReviewMiddleware } from './middleware/local-model-review';
import { registerShellTools } from './modules/shell-tools';
import { createWorkflowObservers } from './modules/repository-workflow-observer';
import { repositoryIdentity } from './modules/repository-identity';
import { governedDataDirectory } from '../data-directory';
import { registerDockerTools } from './modules/docker-tools';
import { BuiltinFamilies } from './modules/builtin-families';
import { toolOperation } from '../../common/task-service';
import { inject, injectable } from '@theia/core/shared/inversify';
import { join } from 'path';
import { realpath, access } from 'fs/promises';
import { TaskService, Task, TaskSnapshot } from '../../common/task-service';
import { InteractionResponse } from '../../common/interaction';
import { SqliteStore } from './storage/sqlite-store';
import { TaskRuntime } from './core/runtime';
import { ToolRegistry } from './core/contracts';
import { OutputSizeLimit, ReadFilesExecutor } from './modules/file-tools';
import { registerRepositoryTools } from './modules/repository-tools';
import { resolveRepositoryTarget } from './modules/repository-tools';
import { ProjectMemory } from './modules/project-memory';
import { registerMemoryTools } from './modules/memory-tools';
import { ContextSelection, ProjectContextIndex } from '../../common/project-context';
import { WorkflowService } from '../../common/workflow-service';
import { WorkflowEngine } from './core/workflow-engine';
import { registerGitTools } from './modules/git-tools';
import { registerWriteTools } from './modules/write-tools';
import { registerWorkflowTools } from './workflows/workflow-tools';
import { changesetDirectory } from './storage/changeset-directory';
import { AskUserTool } from './modules/question-tool';
import { ProjectTools, registerProjectToolManagement } from './project-tool-service';
import { ToolPolicies } from './storage/tool-policies';
import { GitCommand } from './modules/git-command';
import { registerTaskMemoryTools } from './modules/task-memory-tools';

@injectable()
export class TaskServiceImpl implements TaskService {
    @inject(ProjectMcp) protected readonly mcp: ProjectMcp;
    @inject(LocalScriptReviewer) protected readonly localReviewer: LocalScriptReviewer;
    @inject(ModelProviderRegistry) protected readonly models: ModelProviderRegistry;
    @inject(ProjectModelSettings) protected readonly modelSelections: ProjectModelSettings;
    @inject(WorkflowService) protected readonly workflows: WorkflowService;
    @inject(ProjectTools) protected readonly projectTools: ProjectTools;
    @inject(ToolRegistry) protected readonly tools: ToolRegistry;
    @inject(ToolPolicies) protected readonly policies: ToolPolicies;
    private store?: SqliteStore;
    private runtime?: TaskRuntime;
    schedules!: ScheduledTasks;
    private research!:RepositoryResearch;
    private scheduleStore?:SqliteSchedules;
    private scheduleTimer?:ReturnType<typeof setInterval>;
    @inject(RepositoryLifecycle) protected readonly repositoryLifecycle: RepositoryLifecycle;
    @inject(ProjectMemory) private readonly memory: ProjectMemory;
    private taskMemory?: TaskContextMemory;
    private maintenance?: ContextMaintenance;
    repositoryLifecycleParticipants(): readonly RepositoryLifecycleParticipant[] { this.engine(); return [this.research, this.memory, this.taskMemory!, this.maintenance!]; }
    scheduleService():ScheduledTasks{this.engine();return this.schedules;}
    onStart(): void { this.engine(); if(this.scheduleTimer)return;this.scheduleTimer=setInterval(()=>{try{this.store!.recover();void this.schedules.dispatcher.tick().catch(()=>{});}catch{/* Retry recovery on the next timer tick. */}},1000);this.scheduleTimer.unref(); }
    private engine(): TaskRuntime {
        if (!this.runtime) {
            this.store = new SqliteStore(governedDataDirectory('runtime', 'tasks.sqlite'));
            const tools = this.tools; tools.workspaces = new GitTaskWorkspaces(governedDataDirectory('task-workspaces'), this.repositoryLifecycle); tools.guidance=developmentInstructions; registerResearchBehavior(tools); tools.registerModule({ id:'builtin.mcp', version:'1.0.0', register: registry => registerMcpTools(registry, this.mcp) }); tools.middleware.register(new LocalModelReviewMiddleware(this.localReviewer)); const workflows = new WorkflowEngine(this.store, this.workflows, tools, createWorkflowObservers(tools.workspaces), new ChangeSetArtifacts(), [developmentWorkflowFeature], createDevelopmentResultValidators());
            const sources = new GitContextSourceObserver(); const taskMemory = new TaskContextMemory(this.memory,this.store,sources,this.repositoryLifecycle); const maintenance = new ContextMaintenance(this.store,sources,taskMemory,this.repositoryLifecycle); this.taskMemory = taskMemory; this.maintenance = maintenance; tools.lifecycle = new TaskLifecycle(); tools.lifecycle.register(maintenance);
            if (tools.environments) tools.registerModule({ id: 'builtin.environments', version: '1.0.0', register: registry => registerEnvironmentTools(registry, {list:project=>tools.environments!.profiles(project)}) });
            tools.registerModule({ id: 'builtin.files', version: '1.0.0', register: registry => registry.register(new ReadFilesExecutor()) });
            tools.registerModule({ id: 'builtin.questions', version: '1.0.0', register: registry => registry.register(new AskUserTool()) });
            const relatedTasks = new ProjectTaskManagement(this.store, { launch: input => this.runtime!.launch(input) }, this.workflows, task => tools.behaviors.forTask(task).visibility === 'user');
            tools.registerModule({id:'builtin.tasks',version:'1.0.0',register:registry=>registerTaskTools(registry,relatedTasks)});
            tools.registerModule({ id: 'builtin.task-memory', version: '1.0.0', register: registry => registerTaskMemoryTools(registry, this.store!) });
            tools.registerModule({ id: 'builtin.repositories', version: '1.0.0', register: registry => registerRepositoryTools(registry) });
            tools.registerModule({ id: 'builtin.tools', version: '1.0.0', register: registry => registerProjectToolManagement(registry, this.projectTools) });
            tools.registerModule({ id: 'builtin.workflow', version: '1.0.0', register: registry => { workflows.register(registry); registerWorkflowTools(registry, this.workflows, this.store); } });
            tools.registerModule({ id: 'builtin.shell', version: '6.0.0', register: registerShellTools });
            tools.registerModule({ id: 'builtin.docker', version: '1.0.0', register: registerDockerTools });
            tools.registerModule({ id: 'builtin.git', version: '1.0.0', register: registry => { registerGitTools(registry, workflows); registry.register(new GitCommand()); } });
            tools.registerModule({ id: 'builtin.changes', version: '2.0.0', register: registry => registerWriteTools(registry, workflows) });
            tools.registerModule({ id: 'builtin.memory', version: '1.0.0', register: registry => registerMemoryTools(registry, { memory: this.memory, store: this.store!, workflow: workflows, taskMemory, maintenance, index: (project, signal, repositories) => this.contextIndex(project, signal, repositories), analyze: (project, repository) => this.analyzeRepository(project, repository) }) });
            registerSchedulePlanning(tools.intents);
            tools.registerModule({id:'builtin.schedules',version:'1.0.0',register:registry=>registerScheduleTools(registry,()=>this.schedules)});
            for (const family of BuiltinFamilies) if (family.methods.every(method => tools.catalog().some(item => item.executor.definition.name === method.source))) tools.registerFamily(family);
            this.runtime = new TaskRuntime(this.store, this.models, tools, this.policies, new OutputSizeLimit(), this.memory, workflows);
            this.research=new RepositoryResearch(this.runtime,this.store,this.models,this.repositoryLifecycle);
            this.scheduleStore=new SqliteSchedules(governedDataDirectory('runtime','tasks.sqlite'));
            this.schedules=new ScheduledTasks(this.scheduleStore,this.store,this.runtime,{resolve:async project=>{const root=await realpath(project);await access(join(root,'project.theia-workspace'));return root;},prepare:async project=>{const root=await this.project(project);if(!await this.modelSelections.get(root))throw new Error('Choose a model connection for the scheduled task project.');return root;},workflow:async(project,id)=>{await this.workflows.get(project,id);}},new CalendarTriggers(),new SystemClock());
        }
        return this.runtime;
    }
    private async project(path: string): Promise<string> {
        if (typeof path !== 'string' || path.length > 4096) throw new Error('Invalid project path.');
        const root = await realpath(path); await access(join(root, 'project.theia-workspace')); await changesetDirectory(root); this.engine(); await this.policies.initialize(root); await this.modelSelections.get(root); return root;
    }
    async list(projectPath: string): Promise<Task[]> { return this.engine().list(await this.project(projectPath)); }
    async create(projectPath: string, intent?:import('../../common/task-service').TaskIntent,requestId?:string): Promise<Task> { return this.engine().create(await this.project(projectPath),intent,requestId); }
    async followUpOptions(taskId: string): Promise<import('../../common/task-continuation').TaskContinuationOption[]> { return this.engine().followUpOptions(taskId); }
    async complete(taskId: string, acceptanceRevision?: number): Promise<void> { this.engine().complete(taskId, acceptanceRevision); }
    async startFollowUp(taskId: string, workflowId: string, requestId: string): Promise<Task> { return this.engine().startFollowUp(taskId, workflowId, requestId); }
    async setWorkflow(taskId: string, choice: string): Promise<void> { await this.engine().setWorkflow(taskId, choice); }
    async executionHistory(taskId:string,before?:number){return this.engine().executionHistory(taskId,before);}
    async snapshot(taskId: string, executionId?: string, history?:import('../../common/task-service').TaskHistoryRequest): Promise<TaskSnapshot> { return this.engine().snapshot(taskId,executionId,history); }
    async saveDraft(taskId: string, text: string): Promise<void> { this.engine().saveDraft(taskId, text); }
    async send(taskId: string, text: string, requestId: string, origin?:import('../../common/task-service').MessageOrigin): Promise<void> { this.engine().send(taskId, text, requestId, origin); }
    async resume(taskId: string): Promise<void> { this.engine().resume(taskId); }
    async cancel(taskId: string): Promise<void> { this.engine().cancel(taskId); }
    async respondInteraction(interactionId: string, response: InteractionResponse): Promise<void> { await this.engine().respondInteraction(interactionId, response); }
    async readFiles(taskId: string, paths: string[]): Promise<void> { this.engine().invoke(taskId, 'files_read', {paths}); }
    private async contextIndex(project: string, signal: AbortSignal, repositories?:readonly string[]): Promise<ProjectContextIndex> {
        const index = await this.memory.index(project, signal, repositories); this.engine(); const tasks = this.research.jobs(project);
        for (const repo of index.repositories) {
            const { revision: repositoryRevision } = await repositoryIdentity(repo.id, { projectPath: project, signal });
            const analysis = tasks.find(task => task.kind === 'repository-analysis' && task.repository === repo.id && task.repositoryRevision === repositoryRevision);
            if (analysis) {
                const runs = this.store!.runs(analysis.id); const last = runs[runs.length - 1];
                repo.job = { taskId: analysis.id, state: analysis.state, error: last?.error };
                const draft = researchDraft(this.store!, analysis.id, repo.id);
                if (draft.areas.length) { const coverage = contextCoverage(draft.areas, draft.topics); repo.job.progress = { areas: draft.areas.length, cards: draft.topics.length, covered: coverage.covered, unverified: coverage.unverified, pending: coverage.pending }; }
                const review = last && this.store!.actions(last.id).find(action => action.state === 'awaiting_approval' && toolOperation(action) === 'context_publish');
                const interaction = review && this.store!.interactions(analysis.id).find(item => item.actionId === review.id && item.state === 'pending');
                if (review && interaction) repo.job.review = { actionId: review.id, interactionId: interaction.id, proposal: (review.prepared?.proposal as Record<string, unknown>) || review.args };
            }
        }
        return index;
    }
    async repositoryFile(taskId: string, repository: string, path: string): Promise<string> {
        this.engine(); const task = this.store!.task(taskId);
        const target = await resolveRepositoryTarget({ repository, path, offset: 0 }, this.tools.context({ projectPath: task.projectPath, taskId, purpose: task.kind || 'chat', repository: task.repository, signal: AbortSignal.timeout(30000) }), true);
        return pathToFileURL(target.directory).href;
    }
    async projectContext(projectPath: string): Promise<ProjectContextIndex> { return this.contextIndex(await this.project(projectPath), AbortSignal.timeout(20000)); }
    async contextTopics(projectPath: string, repository: string, topics: string[]): Promise<ContextSelection> { return this.memory.get(await this.project(projectPath), repository, topics, AbortSignal.timeout(20000)); }
    async analyzeProject(projectPath: string): Promise<void> {
        const root = await this.project(projectPath);
        for (const job of this.research.jobs(root)) {
            if (!isResearchActive(job.state)) continue;
            const signal = AbortSignal.timeout(10000);
            let current = false;
            try { current = !!job.repository && job.repositoryRevision === (await repositoryIdentity(job.repository, { projectPath: root, signal })).revision; }
            catch { signal.throwIfAborted(); /* A disconnected or replaced checkout cannot continue its old research. */ }
            if (!current) this.engine().cancel(job.id);
        }
        const index = await this.contextIndex(root, AbortSignal.timeout(20000));
        const pending = index.repositories.filter(repo => !repo.context && (!repo.job || !isResearchActive(repo.job.state)));
        for (const repo of pending) await this.analyzeRepository(root, repo.id);
    }
    async analyzeRepository(projectPath: string, repository: string): Promise<Task> {
        const root = await this.project(projectPath);
        await resolveRepositoryTarget({ repository, path: '.', offset: 0 }, { projectPath: root, signal: AbortSignal.timeout(10000) });
        return this.research.start(root, repository);
    }
    onStop(): void { if(this.scheduleTimer)clearInterval(this.scheduleTimer);this.schedules?.dispatcher.stop(); this.runtime?.shutdown(); /* Crash recovery handles any unfinished run on next startup. */ }
}

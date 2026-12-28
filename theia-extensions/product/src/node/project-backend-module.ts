import { ProjectDocumentService, ProjectDocumentServicePath } from '../common/project-document-service';
import { ProjectDocuments } from './project-documents';
import { ChangeSetPresentation } from './harness/modules/changeset-presentation';
import { ConversationService,ConversationServicePath } from '../common/conversation-service';
import { TaskConversations } from './conversations/service';
import { TelegramService,TelegramServicePath } from '../common/telegram-service';
import { TelegramRepository } from './telegram/repository';
import { ProjectTelegram } from './telegram/service';
import { LocalConversationVoice } from './conversations/media';
import { RepositoryLifecycle } from './repositories/lifecycle';
import { ProjectMemory } from './harness/modules/project-memory';
import { ScheduleService, ScheduleServicePath } from '../common/schedule-service';
import { SpeechService, SpeechServicePath } from '../common/speech-service';
import { SpeechRecognition } from './speech/recognition-service';
import { SpeechModels } from './speech/speech-models';
import { McpService, McpServicePath } from '../common/mcp-service';
import { McpRepository } from './mcp/repository';
import { ProjectMcp } from './mcp/service';
import { ModelProviderRegistry } from './harness/core/model-providers';
import { ProjectModelSettings } from './providers/project-model-settings';
import { ClaudeCliConnection, ClaudeCliProvider } from './providers/claude-cli';
import { OpenAiProvider } from './harness/modules/openai-provider';
import { LocalScriptReviewer } from './harness/modules/local-script-review';
import { KnownSecretOutputProtection } from './harness/core/output-protection';
import { EnvironmentRepository } from './environments/environment-repository';
import { EnvironmentResolver } from './environments/execution-environment';
import { EnvironmentService, EnvironmentServicePath } from '../common/environment-service';
import { ModelConnectionService, ModelConnectionServicePath } from '../common/model-connection';
import { ModelConnections } from './model-connections';
import { ChatGptConnectionAdapter } from './model-connections/chatgpt';
import { projectMutations } from './harness/storage/mutation-queue';
import { writeProjectText } from './harness/storage/project-files';
import { governedDataDirectory } from './data-directory';
import { ContainerModule } from '@theia/core/shared/inversify';
import { ConnectionHandler, RpcConnectionHandler } from '@theia/core/lib/common';
import { injectable, inject } from '@theia/core/shared/inversify';
import { mkdir, readFile, writeFile, access, lstat, realpath, symlink, readlink, unlink } from 'fs/promises';
import { constants } from 'fs';
import { join, resolve, dirname } from 'path';
import { randomUUID } from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { ConnectedRepository, CreateProjectRequest, LocalModelStatus, ProjectService, ProjectServicePath, RecentProject, RepositoryRequest } from '../common/project-service';
import { LocalModelService } from './local-model-service';
import { ChatGptService } from './chatgpt-service';
import { BackendApplicationContribution } from '@theia/core/lib/node/backend-application';
import { TaskService, TaskServicePath } from '../common/task-service';
import { TaskServiceImpl } from './harness/task-service-impl';
import { WorkflowService, WorkflowServicePath } from '../common/workflow-service';
import { WorkflowServiceImpl } from './harness/workflows/workflow-service-impl';

import { DiskFileSystemProvider } from '@theia/filesystem/lib/node/disk-file-system-provider';
import { ProjectFileSystemProvider } from './project-file-system-provider';
import { projectDirectories } from '../common/project-structure';
import { ProjectToolService, ProjectToolServicePath } from '../common/project-tool-service';
import { ProjectTools } from './harness/project-tool-service';
import { ToolPolicies } from './harness/storage/tool-policies';
import { ToolRegistry } from './harness/core/contracts';

const execFileAsync = promisify(execFile);

@injectable()
export class ProjectServiceImpl implements ProjectService {
    @inject(RepositoryLifecycle) protected readonly repositoryLifecycle: RepositoryLifecycle;
    @inject(ToolPolicies) protected readonly policies: ToolPolicies;
    @inject(WorkflowService) protected readonly workflows: WorkflowService;
    protected checkoutRoot = governedDataDirectory('checkouts');
    @inject(LocalModelService) protected readonly localModels: LocalModelService;
    @inject(ProjectModelSettings) protected readonly modelSelections: ProjectModelSettings;
    @inject(ModelConnectionService) protected readonly connections: ModelConnectionService;
    modelStatus(): Promise<LocalModelStatus> { return this.localModels.status(); }
    async installLocalModel(): Promise<void> { this.localModels.install(); }
    modelSettings(projectPath: string): Promise<{ providerId: string } | undefined> { return this.modelSelections.get(projectPath); }
    async saveModels(projectPath: string, providerId: string): Promise<void> {
        if ((await this.connections.status(providerId)).state !== 'connected') throw new Error('Connect the selected model provider before opening the project.');
        await this.modelSelections.save(projectPath, providerId);
    }
    protected registryPath = governedDataDirectory('recent-projects.json');

    async listRecent(): Promise<RecentProject[]> {
        try { return (JSON.parse(await readFile(this.registryPath, 'utf8')) as RecentProject[]).filter(project => project.opened === true); } catch { return []; }
    }

    async createProject(request: CreateProjectRequest): Promise<RecentProject> {
        const name = request.name.trim().normalize('NFC');
        if (!name || name === '.' || name === '..' || /[\/\\\x00-\x1f]/.test(name)) throw new Error('Enter a project name without path separators.');
        const root = resolve(request.parentDirectory, name);
        await mkdir(root, { recursive: false });
        await Promise.all(projectDirectories.map(part => mkdir(join(root, part))));
        const description = request.description.trim() || 'Project context for governed agents.';
        const project: RecentProject = { name, path: root, description, updatedAt: new Date().toISOString() };
        await writeFile(join(root, 'project.theia-workspace'), JSON.stringify({ folders: [{ name: 'Project', path: '.' }], governedProject: { name, description }, governedRepositories: [] }, undefined, 2));
        await this.workflows.initialize(root);
        await this.policies.initialize(root);
        this.localModels.ensureSetup();
        return project;
    }

    async connectRepository(request: RepositoryRequest): Promise<void> {
        if (!/^[a-z0-9][a-z0-9-]*$/i.test(request.id)) throw new Error('Use letters, numbers, and hyphens for the repository name.');
        const projectPath = await realpath(request.projectPath);
        await projectMutations.run(`repositories:${projectPath}`, () => this.connect(projectPath, request));
    }

    private async connect(projectPath: string, request: RepositoryRequest): Promise<void> {
        this.repositoryLifecycle.assertAvailable(projectPath, request.id);
        const repositories = await this.readRepositories(projectPath);
        if (repositories.some(repository => repository.id === request.id)) throw new Error('A repository with this name is already connected.');
        if (request.kind === 'local' && repositories.some(repository => repository.path === resolve(request.source))) throw new Error('This folder is already connected.');
        let localPath = request.source;
        if (request.kind === 'local') {
            localPath = resolve(request.source);
            await access(join(localPath, '.git'), constants.F_OK);
            const result = await execFileAsync('git', ['-C', localPath, 'rev-parse', '--is-inside-work-tree'], { timeout: 10000 });
            if (result.stdout.trim() !== 'true') throw new Error('The selected folder is not a Git repository.');
        } else {
            const checkoutDirectory = join(this.checkoutRoot, randomUUID());
            await mkdir(checkoutDirectory, { recursive: true });
            const destination = join(checkoutDirectory, request.id);
            await execFileAsync('git', ['-c', 'credential.interactive=false', 'clone', '--filter=blob:none', '--', request.source, destination], { timeout: 120000 });
            localPath = destination;
        }
        repositories.push({ id: request.id, path: localPath, source: request.kind, connectionId: randomUUID() });
        await this.saveRepositories(projectPath, repositories);
    }

    async listRepositories(projectPath: string): Promise<ConnectedRepository[]> {
        projectPath = await realpath(projectPath);
        return projectMutations.run(`repositories:${projectPath}`, () => this.readRepositories(projectPath));
    }

    private async readRepositories(projectPath: string): Promise<ConnectedRepository[]> {
        const workspace = JSON.parse(await readFile(join(resolve(projectPath), 'project.theia-workspace'), 'utf8'));
        if (!Array.isArray(workspace.governedRepositories) || !Array.isArray(workspace.folders) || workspace.folders.length !== 1 || workspace.folders[0].path !== '.') throw new Error('Unsupported project workspace format. Recreate the project using the current IDE.');
        const repositories: ConnectedRepository[] = workspace.governedRepositories;
        return repositories;
    }

    async removeRepository(projectPath: string, id: string): Promise<void> {
        if (!/^[a-z0-9][a-z0-9-]*$/i.test(id)) throw new Error('Invalid repository ID.');
        projectPath = await realpath(projectPath);
        await projectMutations.run(`repositories:${projectPath}`, async () => {
            const repositories = await this.readRepositories(projectPath); const repository = repositories.find(item => item.id === id);
            const link = join(projectPath, 'repositories', id);
            const entry = await lstat(link).catch(error => { if (error.code === 'ENOENT') return undefined; throw error; });
            if (repository && entry?.isSymbolicLink() && resolve(dirname(link), await readlink(link)) !== resolve(repository.path)) throw new Error('Repository link was changed. No files were removed.');
            await this.repositoryLifecycle.remove({ projectPath, repository: id }, async () => {
                if (!repository) return;
                if (entry?.isSymbolicLink()) await unlink(link);
                try { await this.saveRepositories(projectPath, repositories.filter(item => item.id !== id)); }
                catch (error) { if (entry?.isSymbolicLink()) await this.ensureRepositoryLink(projectPath, repository); throw error; }
            });
        });
    }

    protected async ensureRepositoryLink(projectPath: string, repository: ConnectedRepository): Promise<void> {
        if (!/^[a-z0-9][a-z0-9-]*$/i.test(repository.id)) throw new Error('Invalid repository name in project metadata.');
        const directory = join(resolve(projectPath), 'repositories');
        await mkdir(directory, { recursive: true });
        if ((await lstat(directory)).isSymbolicLink()) throw new Error('The repositories directory must be a real project folder.');
        const link = join(directory, repository.id); const target = resolve(repository.path);
        try {
            const entry = await lstat(link);
            if (entry.isSymbolicLink() && resolve(dirname(link), await readlink(link)) === target) return;
            // Preserve physical checkouts made by earlier app versions.
            if (entry.isDirectory() && link === target) return;
            throw new Error(`repositories/${repository.id} already exists and points elsewhere. Nothing was overwritten.`);
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
            await symlink(target, link, 'dir');
        }
    }

    protected async saveRepositories(projectPath: string, repositories: ConnectedRepository[]): Promise<void> {
        for (const repository of repositories) await this.ensureRepositoryLink(projectPath, repository);
        const workspacePath = join(projectPath, 'project.theia-workspace');
        const workspace = JSON.parse(await readFile(workspacePath, 'utf8'));
        delete workspace.governedRepositoryRevision;
        await writeProjectText(projectPath, [], 'project.theia-workspace', JSON.stringify({ ...workspace, folders: [{ name: 'Project', path: '.' }], governedRepositories: repositories }, undefined, 2));
    }

    async openProject(project: RecentProject): Promise<string> {
        const workspacePath = join(resolve(project.path), 'project.theia-workspace');
        await access(workspacePath, constants.F_OK);
        await this.listRepositories(project.path);
        const recents = (await this.listRecent()).filter(item => item.path !== project.path);
        recents.unshift({ ...project, opened: true, updatedAt: new Date().toISOString() });
        await mkdir(governedDataDirectory(), { recursive: true });
        await writeFile(this.registryPath, JSON.stringify(recents.slice(0, 12), undefined, 2));
        return workspacePath;
    }
}

export default new ContainerModule((bind, _unbind, _isBound, rebind) => {
    bind(RepositoryLifecycle).toDynamicValue(ctx => {
        const lifecycle = new RepositoryLifecycle(); lifecycle.registerProvider(() => ctx.container.get(TaskServiceImpl).repositoryLifecycleParticipants()); return lifecycle;
    }).inSingletonScope();
    bind(ProjectMemory).toDynamicValue(ctx => new ProjectMemory(ctx.container.get(RepositoryLifecycle))).inSingletonScope();
    bind(ProjectMcp).toDynamicValue(() => new ProjectMcp(new McpRepository(governedDataDirectory('runtime','mcp.sqlite')))).inSingletonScope();
    bind(McpService).toService(ProjectMcp);
    bind(BackendApplicationContribution).toService(ProjectMcp);
    bind(ConnectionHandler).toDynamicValue(ctx => new RpcConnectionHandler(McpServicePath, () => ctx.container.get(McpService))).inSingletonScope();
    bind(LocalScriptReviewer).toConstantValue(new LocalScriptReviewer());
    bind(EnvironmentRepository).toDynamicValue(() => new EnvironmentRepository(governedDataDirectory('runtime','environments.sqlite'))).inSingletonScope();
    bind(EnvironmentService).toService(EnvironmentRepository);
    bind(EnvironmentResolver).toDynamicValue(ctx => new EnvironmentResolver(ctx.container.get(EnvironmentRepository), new KnownSecretOutputProtection())).inSingletonScope();
    bind(ConnectionHandler).toDynamicValue(ctx => new RpcConnectionHandler(EnvironmentServicePath, () => ctx.container.get(EnvironmentService))).inSingletonScope();
    bind(ToolRegistry).toConstantValue(new ToolRegistry());
    bind(ToolPolicies).toDynamicValue(ctx => new ToolPolicies(ctx.container.get(ToolRegistry))).inSingletonScope();
    bind(ProjectTools).toDynamicValue(ctx => new ProjectTools(ctx.container.get(ToolRegistry), ctx.container.get(ToolPolicies), undefined, undefined, ctx.container.get(EnvironmentResolver))).inSingletonScope();
    bind(ProjectToolService).toService(ProjectTools);
    bind(ProjectDocumentService).toDynamicValue(() => new ProjectDocuments([new ChangeSetPresentation()])).inSingletonScope();
    bind(ConnectionHandler).toDynamicValue(ctx => new RpcConnectionHandler(ProjectDocumentServicePath, () => ctx.container.get(ProjectDocumentService))).inSingletonScope();
    bind(BackendApplicationContribution).toService(ProjectTools);
    bind(ConnectionHandler).toDynamicValue(ctx => new RpcConnectionHandler(ProjectToolServicePath, () => ctx.container.get(ProjectToolService))).inSingletonScope();
    rebind(DiskFileSystemProvider).to(ProjectFileSystemProvider);
    bind(WorkflowServiceImpl).toSelf().inSingletonScope();
    bind(WorkflowService).toService(WorkflowServiceImpl);
    bind(ConnectionHandler).toDynamicValue(ctx => new RpcConnectionHandler(WorkflowServicePath, () => ctx.container.get(WorkflowService))).inSingletonScope();
    bind(TaskServiceImpl).toSelf().inSingletonScope();
    bind(TaskService).toService(TaskServiceImpl);
    bind(ScheduleService).toDynamicValue(ctx=>{const tasks=ctx.container.get(TaskServiceImpl);return tasks.scheduleService();}).inSingletonScope();
    bind(ConnectionHandler).toDynamicValue(ctx=>new RpcConnectionHandler(ScheduleServicePath,()=>ctx.container.get(ScheduleService))).inSingletonScope();
    bind(BackendApplicationContribution).toService(TaskServiceImpl);
    bind(ConversationService).toDynamicValue(ctx=>new TaskConversations(ctx.container.get(TaskService))).inSingletonScope();
    bind(ConnectionHandler).toDynamicValue(ctx=>new RpcConnectionHandler(ConversationServicePath,()=>ctx.container.get(ConversationService))).inSingletonScope();
    bind(ProjectTelegram).toDynamicValue(ctx=>new ProjectTelegram(new TelegramRepository(governedDataDirectory('runtime','telegram.sqlite')),ctx.container.get(ConversationService),new LocalConversationVoice(ctx.container.get(SpeechService)))).inSingletonScope();
    bind(TelegramService).toService(ProjectTelegram);
    bind(ConnectionHandler).toDynamicValue(ctx=>new RpcConnectionHandler(TelegramServicePath,()=>ctx.container.get(TelegramService))).inSingletonScope();
    bind(BackendApplicationContribution).toService(ProjectTelegram);
    bind(ConnectionHandler).toDynamicValue(ctx => new RpcConnectionHandler(TaskServicePath, () => ctx.container.get(TaskService))).inSingletonScope();
    bind(SpeechModels).toDynamicValue(() => new SpeechModels(governedDataDirectory('runtime', 'speech'))).inSingletonScope();
    bind(SpeechRecognition).toDynamicValue(ctx => new SpeechRecognition(ctx.container.get(SpeechModels))).inSingletonScope();
    bind(BackendApplicationContribution).toService(SpeechRecognition);
    bind(SpeechService).toDynamicValue(ctx => {
        const models = ctx.container.get(SpeechModels); const recognition = ctx.container.get(SpeechRecognition);
        return { prepareRecognition: () => recognition.prepareRecognition(), recognize: (id: string, pcm: string) => recognition.recognize(id, pcm), cancelRecognition: (id: string) => recognition.cancelRecognition(id), status: () => models.status(), save: (preferences: import('../common/speech-service').SpeechPreferences) => models.save(preferences), retry: () => models.retry() };
    }).inSingletonScope();
    bind(BackendApplicationContribution).toService(SpeechModels);
    bind(ConnectionHandler).toDynamicValue(ctx => new RpcConnectionHandler(SpeechServicePath, () => ctx.container.get(SpeechService))).inSingletonScope();
    bind(LocalModelService).toSelf().inSingletonScope();
    bind(BackendApplicationContribution).toService(LocalModelService);
    bind(ModelConnectionService).toDynamicValue(ctx => { const connections = new ModelConnections(); connections.register(new ChatGptConnectionAdapter(ctx.container.get(ChatGptService))); connections.register(ctx.container.get(ClaudeCliConnection)); return connections; }).inSingletonScope();
    bind(ConnectionHandler).toDynamicValue(ctx => new RpcConnectionHandler(ModelConnectionServicePath, () => ctx.container.get(ModelConnectionService))).inSingletonScope();
    bind(ClaudeCliConnection).toDynamicValue(() => new ClaudeCliConnection()).inSingletonScope();
    bind(ModelProviderRegistry).toDynamicValue(ctx => new ModelProviderRegistry([
        new OpenAiProvider(ctx.container.get(ChatGptService)), new ClaudeCliProvider(ctx.container.get(ClaudeCliConnection))
    ])).inSingletonScope();
    bind(ProjectModelSettings).toDynamicValue(ctx => new ProjectModelSettings(ctx.container.get(ModelProviderRegistry))).inSingletonScope();
    bind(ChatGptService).toSelf().inSingletonScope();
    bind(BackendApplicationContribution).toService(ChatGptService);
    bind(ProjectServiceImpl).toSelf().inSingletonScope();
    bind(ProjectService).toService(ProjectServiceImpl);
    bind(ConnectionHandler).toDynamicValue(ctx => new RpcConnectionHandler(ProjectServicePath, () => ctx.container.get(ProjectService))).inSingletonScope();
});

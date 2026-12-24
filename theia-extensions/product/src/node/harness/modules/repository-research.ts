import { RepositoryAccess, RepositoryLifecycleParticipant, RepositoryRemoval } from '../../repositories/lifecycle';
import { repositoryIdentity } from './repository-identity';
import { randomUUID } from 'crypto';
import { Task, toolOperation } from '../../../common/task-service';
import { HarnessStore, ToolRegistry } from '../core/contracts';
import { ModelProviderSource } from '../core/model-providers';
import { TaskRuntime } from '../core/runtime';
export function registerResearchBehavior(tools:ToolRegistry):void {
    tools.behaviors.register({id:'repository-analysis',visibility:'system',automaticTitle:false,workflows:false,beforeModel:(_task,actions)=>actions().some(action=>action.state==='succeeded'&&toolOperation(action)==='context_publish')?{state:'completed'}:undefined,onMessage:()=>({state:'failed',error:'Research ended without saving a context map. Run the analysis again to retry.'})});
}
export function isResearchActive(state: string): boolean { return ['running', 'awaiting_approval', 'waiting_input', 'waiting_review'].includes(state); }
export class RepositoryResearch implements RepositoryLifecycleParticipant {
    readonly id = 'repository-research';
    async quiesce(event: RepositoryRemoval) { await Promise.all(this.jobs(event.projectPath).filter(task => task.repository === event.repository && isResearchActive(task.state)).map(task => this.runtime.cancelAndWait(task.id))); }
    constructor(private readonly runtime:TaskRuntime,private readonly store:HarnessStore,private readonly models:ModelProviderSource, private readonly access?: RepositoryAccess){}
    jobs(project:string):Task[]{return this.store.tasks(project).filter(task=>task.kind==='repository-analysis');}
    async start(projectPath: string, repository: string): Promise<Task> {
        this.access?.assertAvailable(projectPath, repository); const connection = this.access?.version(projectPath, repository);
        if (!/^[a-z0-9][a-z0-9-]*$/i.test(repository)) throw new Error('Choose a connected repository.');
        const { revision: repositoryRevision } = await repositoryIdentity(repository, { projectPath, signal: AbortSignal.timeout(10000) });
        this.access?.assertAvailable(projectPath, repository);
        if (connection !== this.access?.version(projectPath, repository)) throw new Error('Repository connection changed while starting analysis.');
        const existing = this.store.tasks(projectPath).find(task => task.kind === 'repository-analysis' && task.repository === repository && task.repositoryRevision === repositoryRevision && isResearchActive(task.state));
        if (existing) return existing;
        const provider = this.models.forProject(projectPath);
        const resumable = this.store.tasks(projectPath).find(task => task.kind === 'repository-analysis' && task.repository === repository && task.repositoryRevision === repositoryRevision && task.providerId === provider.id && ['failed', 'interrupted'].includes(task.state));
        if (resumable) { this.runtime.resume(resumable.id); return this.store.task(resumable.id); }
        const task = this.runtime.create(projectPath); task.kind = 'repository-analysis'; task.workflowMode = 'chat'; task.repository = repository; task.repositoryRevision = repositoryRevision; task.title = `Analyze ${repository}`; this.store.putTask(task);
        this.runtime.send(task.id, `Analyze repository ${repository} and save its compact architecture context with source references.`, randomUUID());
        return this.store.task(task.id);
    }
}

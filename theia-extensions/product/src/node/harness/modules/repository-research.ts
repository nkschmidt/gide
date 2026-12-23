import { randomUUID } from 'crypto';
import { Task, toolOperation } from '../../../common/task-service';
import { HarnessStore, ToolRegistry } from '../core/contracts';
import { ModelProviderSource } from '../core/model-providers';
import { TaskRuntime } from '../core/runtime';
export function registerResearchBehavior(tools:ToolRegistry):void {
    tools.behaviors.register({id:'repository-analysis',visibility:'system',automaticTitle:false,workflows:false,beforeModel:(_task,actions)=>actions().some(action=>action.state==='succeeded'&&toolOperation(action)==='context_publish')?{state:'completed'}:undefined,onMessage:()=>({state:'failed',error:'Research ended without saving a context map. Run the analysis again to retry.'})});
}
export class RepositoryResearch {
    constructor(private readonly runtime:TaskRuntime,private readonly store:HarnessStore,private readonly models:ModelProviderSource){}
    jobs(project:string):Task[]{return this.store.tasks(project).filter(task=>task.kind==='repository-analysis');}
    start(projectPath: string, repository: string, repositoryRevision?: string): Task {
        if (!/^[a-z0-9][a-z0-9-]*$/i.test(repository)) throw new Error('Choose a connected repository.');
        const existing = this.store.tasks(projectPath).find(task => task.kind === 'repository-analysis' && task.repository === repository && task.repositoryRevision === repositoryRevision && ['running', 'awaiting_approval'].includes(task.state));
        if (existing) return existing;
        const provider = this.models.forProject(projectPath);
        const resumable = this.store.tasks(projectPath).find(task => task.kind === 'repository-analysis' && task.repository === repository && task.repositoryRevision === repositoryRevision && task.providerId === provider.id && ['failed', 'interrupted'].includes(task.state));
        if (resumable) { this.runtime.resume(resumable.id); return this.store.task(resumable.id); }
        const task = this.runtime.create(projectPath); task.kind = 'repository-analysis'; task.workflowMode = 'chat'; task.repository = repository; task.repositoryRevision = repositoryRevision; task.title = `Analyze ${repository}`; this.store.putTask(task);
        this.runtime.send(task.id, `Analyze repository ${repository} and save its compact architecture context with source references.`, randomUUID());
        return this.store.task(task.id);
    }
}

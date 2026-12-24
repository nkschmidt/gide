import { RepositoryAccess, RepositoryLifecycleParticipant, RepositoryRemoval } from '../../repositories/lifecycle';
import { repositoryContextActions, invalidateRepositoryContext } from './repository-context-actions';
import { canonicalContextPath } from './research-draft';
import { Task, toolOperation } from '../../../common/task-service';
import { ContextSelection, ProjectContextIndex, RepositoryContext } from '../../../common/project-context';
import { HarnessStore, ToolContext } from '../core/contracts';
import { ProjectMemory, MemoryUpdate } from './project-memory';
import { ContextSourceObserver, ContextSourceVersion } from './context-source-observer';
import { observedSources } from './observed-sources';
import { SafeToolError } from './file-tools';
interface Snapshot { version: ContextSourceVersion; saved?: RepositoryContext; }
/** One invocation owns its selected resource snapshot; no cross-call freshness cache. */
export class TaskContextMemory implements RepositoryLifecycleParticipant {
    readonly id = 'task-context';
    async cleanup(event: RepositoryRemoval) { invalidateRepositoryContext(this.store, event); }
    constructor(readonly memory: ProjectMemory, readonly store: HarnessStore, readonly sources: ContextSourceObserver, private readonly access?: RepositoryAccess) {}
    async version(context: ToolContext, repository: string) {
        if (!context.taskId) throw new SafeToolError('Task context requires a task.');
        const version = (await this.sources.capture(this.store.task(context.taskId), context, [repository]))[repository];
        if (!version) throw new SafeToolError('Repository is not connected.');
        return version;
    }
    private updates(task: Task, repository: string) {
        return repositoryContextActions(this.store, task.id, repository).filter(action => toolOperation(action) === 'context_update' && action.state === 'succeeded' && action.args.repository === repository)
            .map(action => ({ value: action.args, update: { expectedGeneration: action.args.expectedGeneration as string | null, retire: action.args.retire as MemoryUpdate['retire'] } }));
    }
    async preview(context: ToolContext, repository: string, extra?: Record<string, unknown>, snapshot?: Snapshot) {
        const task = this.store.task(context.taskId!);
        if (!snapshot) {
            const [version, index] = await Promise.all([this.version(context, repository), this.memory.index(context.projectPath, context.signal, [repository])]);
            snapshot = { version, saved: index.repositories.find(repo => repo.id === repository)?.context };
        }
        const generation = snapshot.saved?.generation || null;
        const updates = this.updates(task, repository).filter(item => item.update.expectedGeneration === generation);
        if (extra) updates.push({ value: extra, update: { expectedGeneration: extra.expectedGeneration as string | null, retire: extra.retire as MemoryUpdate['retire'] } });
        return { ...snapshot, value: await this.memory.previewChain(context.projectPath, repository, updates, observedSources(this.store, task.id, repository)) };
    }
    async prepare(args: Record<string, unknown>, context: ToolContext) {
        this.access?.assertAvailable(context.projectPath, String(args.repository));
        const value = await this.preview(context, String(args.repository), args);
        this.access?.assertAvailable(context.projectPath, String(args.repository));
        const observed = observedSources(this.store, context.taskId!, String(args.repository));
        return { sourceFingerprint: value.version.fingerprint, topicSources: (args.topics as import('../../../common/project-context').ContextTopic[]).map(topic => ({ id: topic.id, sources: [...new Set([...topic.facts.flatMap(f => f.evidence), ...topic.examples.map(e => e.path)])].map(path => { const canonical = canonicalContextPath(String(args.repository), path); return { path: canonical, digest: observed.get(canonical)?.digest || '' }; }) })) };
    }
    async currentEvidence(context: ToolContext, repository: string) {
        const task = this.store.task(context.taskId!); const latest = new Map<string, { path: string; digest: string }[]>();
        for (const action of repositoryContextActions(this.store, task.id, repository)) if (action.state === 'succeeded' && toolOperation(action) === 'context_update' && action.args.repository === repository)
            for (const topic of action.prepared?.topicSources as { id: string; sources: { path: string; digest: string }[] }[] || []) latest.set(topic.id, topic.sources);
        return this.memory.verifyEvidence(context.projectPath, [...latest.values()].flat(), context);
    }
    async stage(args: Record<string, unknown>, prepared: Record<string, unknown>, context: ToolContext) {
        this.access?.assertAvailable(context.projectPath, String(args.repository));
        const value = await this.preview(context, String(args.repository), args);
        this.access?.assertAvailable(context.projectPath, String(args.repository));
        if (value.version.fingerprint !== prepared.sourceFingerprint) throw new SafeToolError('Source changed after the task memory proposal. Read and restage the affected topics.');
        return { staged: true, scope: 'task', repository: args.repository, sourceFingerprint: value.version.fingerprint, topics: (args.topics as { id: string }[]).map(t => t.id), message: 'Task-local architecture knowledge. Shared project memory is unchanged until verified on the base branch.' };
    }
    async get(repository: string, topics: string[], context: ToolContext): Promise<ContextSelection> {
        if (!this.updates(this.store.task(context.taskId!), repository).length) return this.memory.get(context.projectPath, repository, topics, context.signal);
        const overlay = await this.preview(context, repository);
        if (!overlay.value) return this.memory.get(context.projectPath, repository, topics, context.signal);
        const existing = topics.filter(id => overlay.saved?.topics.some(t => t.id === id));
        const base = existing.length ? await this.memory.get(context.projectPath, repository, existing, context.signal) : undefined;
        const selected = overlay.value.topics.filter(t => topics.includes(t.id));
        if (selected.length !== topics.length || !topics.length || topics.length > 2) throw new SafeToolError('Select one or two known task context topics.');
        const sources = new Map(base?.sources.map(s => [s.path, s]) || []);
        for (const source of observedSources(this.store, context.taskId!, repository).values()) sources.set(source.path, { path: source.path, digest: source.digest });
        const paths = new Set(selected.flatMap(t => [...t.facts.flatMap(f => f.evidence), ...t.examples.map(e => e.path)]));
        return { scope: 'task', repository, generation: overlay.saved?.generation, summary: overlay.value.summary, revision: overlay.version.fingerprint, updatedAt: Date.now(), freshness: await this.currentEvidence(context, repository) ? 'current' : 'changed', note: 'Task-local context; verify source observations before reuse. Shared base-branch memory is separate.', topics: selected, sources: [...sources.values()].filter(s => paths.has(s.path)) };
    }
    async index(value: ProjectContextIndex, context: ToolContext) {
        const task = this.store.task(context.taskId!);
        const selected = value.repositories.filter(repo => this.updates(task, repo.id).some(item => item.update.expectedGeneration === (repo.context?.generation || null)));
        if (!selected.length) return value;
        const versions = await this.sources.capture(task, context, selected.map(repo => repo.id));
        for (const repo of selected) {
            if (!versions[repo.id]) throw new SafeToolError('Repository is not connected.');
            const overlay = await this.preview(context, repo.id, undefined, { version: versions[repo.id], saved: repo.context });
            if (!overlay.value) continue;
            repo.context = { ...repo.context, scope: 'task', repository: repo.id, generation: repo.context?.generation || '', updatedAt: Date.now(), revision: overlay.version.fingerprint, dirty: true, freshness: await this.currentEvidence(context, repo.id) ? 'current' : 'changed', note: 'Task-local architecture overlay.', summary: overlay.value.summary, topics: overlay.value.topics.map(({ id, title, summary, whenToUse, areas }) => ({ id, title, summary, whenToUse, areas })) };
        }
        return value;
    }
    async promote(repository: string, context: ToolContext) {
        if (!await this.currentEvidence(context, repository)) throw new SafeToolError('Previously staged task topics have changed sources. Revalidate and restage them before reconciliation.');
        const overlay = await this.preview(context, repository);
        if (!overlay.value) throw new SafeToolError('No current task context update.');
        if (!overlay.version.canonical) return { scope: 'task', promoted: false };
        await this.memory.publishTaskSnapshot(context.projectPath, overlay.value, observedSources(this.store, context.taskId!, repository), context.signal, overlay.saved?.generation || null);
        return { scope: 'project', promoted: true };
    }
}

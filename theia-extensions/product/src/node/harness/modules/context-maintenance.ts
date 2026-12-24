import { RepositoryAccess, RepositoryLifecycleParticipant, RepositoryRemoval } from '../../repositories/lifecycle';
import { repositoryContextActions } from './repository-context-actions';
import { observedActionEvidence } from './observed-sources';
import { Action, Task, toolOperation } from '../../../common/task-service';
import { HarnessStore, ToolContext, ToolRegistry } from '../core/contracts';
import { TaskLifecycleParticipant } from '../core/task-lifecycle';
import { ContextSourceObserver, ContextSourceVersion } from './context-source-observer';
import { TaskContextMemory } from './task-context-memory';
import { SafeToolError } from './file-tools';
import { scopeAccess } from '../core/tool-access';
interface State { version: 1; observed: Record<string, ContextSourceVersion>; checked: Record<string, string>; receipts: Record<string, { fingerprint: string; decision: string; reason: string; references: string[]; at: number; scope?: string }>; }
export class ContextMaintenance implements TaskLifecycleParticipant, RepositoryLifecycleParticipant {
    async cleanup(event: RepositoryRemoval) {
        for (const task of this.store.tasks(event.projectPath)) { const state = this.state(task); if (!state) continue; delete state.observed[event.repository]; delete state.checked[event.repository]; delete state.receipts[event.repository]; this.save(task, state); }
    }
    readonly id = 'project-context';
    applies(task: Task): boolean { return task.kind !== 'repository-analysis'; }
    constructor(private readonly store: HarnessStore, readonly sources: ContextSourceObserver, readonly overlays: TaskContextMemory, private readonly access?: RepositoryAccess) {}
    progress(task: Task) { const state = this.state(task); return state ? { observed: state.observed, checked: state.checked } : undefined; }
    private state(task: Task) { return task.maintenance?.[this.id] as State | undefined; }
    private save(task: Task, state: State) { const current = this.store.task(task.id); current.maintenance = { ...current.maintenance, [this.id]: state }; this.store.putTask(current); task.maintenance = current.maintenance; }
    async observe(task: Task, context: ToolContext, repositories?: readonly string[]) {
        if (task.kind === 'repository-analysis') return;
        const version = this.access?.version(context.projectPath);
        const observed = await this.sources.capture(task, context, repositories); context.signal.throwIfAborted();
        if (version !== this.access?.version(context.projectPath)) return;
        let state = this.state(this.store.task(task.id));
        if (!state) state = { version: 1, observed, checked: Object.fromEntries(Object.entries(observed).map(([id, value]) => [id, value.fingerprint])), receipts: {} };
        else state = { ...state, observed: repositories ? { ...state.observed, ...observed } : observed };
        this.save(task, state);
    }
    async afterAction(task: Task, action: Action, context: ToolContext) {
        if (action.operation?.effects.some(effect => ['write', 'delete', 'execute', 'unknown'].includes(effect))) {
            const resources = action.operation.resources;
            const unrelated = new Set(['task-state', 'project-artifact', 'project-context', 'tool']);
            if (!resources?.length || resources.some(resource => resource.type !== 'repository-source' && !unrelated.has(resource.type))) await this.observe(task, context);
            else {
                const repositories = [...new Set(resources.filter(resource => resource.type === 'repository-source' && resource.change !== 'read').map(resource => resource.id))];
                if (repositories.length) await this.observe(task, context, repositories);
            }
        }
        if (action.state === 'succeeded') {
            const changed = action.operation?.resources?.filter(resource => resource.type === 'project-context' && resource.change !== 'read').map(resource => resource.id) || [];
            if (changed.length) { const state = this.state(task); if (state) { for (const id of changed) delete state.checked[id]; this.save(task, state); } }
        }
    }
    pending(task: Task) { const state = this.state(task); return state ? Object.keys(state.observed).filter(id => state.checked[id] !== state.observed[id].fingerprint || state.observed[id].canonical && state.receipts[id]?.decision === 'updated' && state.receipts[id]?.scope === 'task') : []; }
    references(task: Task) { return this.pending(task).length ? ['builtin.context#index', 'builtin.context#get', 'builtin.context#update', 'builtin.context#reconcile', 'builtin.files#read', 'builtin.files#search', 'builtin.repositories#list', 'builtin.repositories#browse'] : []; }
    instructions(task: Task) {
        const pending = this.pending(task);
        if (!pending.length) return 'KERNEL CONTEXT MAINTENANCE: no pending source changes.';
        const evidence = pending.flatMap(repository => repositoryContextActions(this.store, task.id, repository).filter(action => action.state === 'succeeded').slice(-30).flatMap(action => {
            const files = observedActionEvidence(action, repository);
            return files.length || action.args.repository === repository && ['context_get', 'context_update'].includes(toolOperation(action)) ? [{ id: action.id, repository, files }] : [];
        }));
        return 'KERNEL CONTEXT MAINTENANCE: independent of workflow steps. Verify affected facts and stage only durable architecture changes. Use context.reconcile for each pending repository with explicit successful evidence references. File evidence is checked only for those references, not all historical reads. For deletions use files.read with view metadata to establish absence; metadata alone cannot create architecture facts. Evidence may have become stale: reread the affected resource. Unmerged updates stay task-local. Pending repositories: ' + pending.join(', ') + '. Evidence candidates: ' + JSON.stringify(evidence);
    }
    assertSettled(task: Task) { if (this.pending(task).length) throw new SafeToolError('Kernel context maintenance is pending. Revalidate affected topics, stage important changes with context.update, then call context.reconcile (updated or justified unchanged) before completing.'); }
    async reconcile(args: Record<string, unknown>, context: ToolContext) {
        if (!context.taskId || typeof args.repository !== 'string' || !['updated', 'unchanged'].includes(String(args.decision)) || typeof args.reason !== 'string' || args.reason.trim().length < 20 || args.reason.length > 1200 || !Array.isArray(args.references) || !args.references.length || args.references.length > 20) throw new SafeToolError('Provide a repository, updated/unchanged decision, a concrete reason and successful evidence action IDs.');
        const task = this.store.task(context.taskId); await this.observe(task, context, [args.repository]); const state = this.state(task)!;
        if (!state.observed[args.repository]) throw new SafeToolError('Repository is not connected.');
        const actions = repositoryContextActions(this.store, task.id, args.repository);
        const referenced = args.references.map(id => actions.find(action => action.id === id && action.state === 'succeeded'));
        if (referenced.some(action => !action || !(['context_get', 'context_update'].includes(toolOperation(action)) && action.args.repository === args.repository) && !observedActionEvidence(action, String(args.repository)).length)) throw new SafeToolError('References must be successful current-task context/source actions in this repository.');
        let result: object = { scope: 'task', promoted: false };
        if (args.decision === 'updated') {
            if (!referenced.some(action => action && toolOperation(action) === 'context_update' && action.prepared?.sourceFingerprint === state.observed[String(args.repository)].fingerprint)) throw new SafeToolError('An updated decision requires a successful task-context update for the current source fingerprint.');
            result = await this.overlays.promote(args.repository, context);
        } else {
            const selected = new Map<string, string | null>();
            for (const action of referenced) for (const source of observedActionEvidence(action!, args.repository)) {
                if (selected.has(source.path) && selected.get(source.path) !== source.digest) throw new SafeToolError('References contain conflicting source versions. Select the current observation.');
                selected.set(source.path, source.digest);
            }
            const evidence = [...selected].map(([path, digest]) => ({ path, digest }));
            if (!evidence.length || !await this.overlays.memory.verifyObservations(context.projectPath, evidence, context)) throw new SafeToolError('Selected source evidence is stale or missing. Reread these paths (metadata view supports absence): ' + evidence.map(item => item.path).join(', '));
        }
        const latest = (await this.sources.capture(task, context, [args.repository]))[args.repository];
        if (!latest || latest.fingerprint !== state.observed[args.repository].fingerprint) throw new SafeToolError('Source changed during context reconciliation. Check it again.');
        state.checked[args.repository] = latest.fingerprint;
        state.receipts[args.repository] = { fingerprint: latest.fingerprint, decision: String(args.decision), reason: args.reason, references: args.references as string[], at: Date.now(), scope: (result as { scope?: string }).scope };
        this.save(task, state); this.store.event(task.id, context.runId, 'context.reconciled', { repository: args.repository, ...result });
        return JSON.stringify({ repository: args.repository, checked: true, ...result });
    }
}
export function registerContextReconciliation(registry: ToolRegistry, maintenance?: ContextMaintenance) {
    registry.register({ access: scopeAccess({ 'context-reconciliation': 'allow' }, undefined, ['read']), definition: { name: 'context_reconcile', description: 'Record a source-verified task memory decision. Use updated after staging current context changes, or unchanged with a concrete reason and selected current file/absence observations. Only explicit references are verified; past unrelated reads are not obligations. Does not grant tool permissions.', parameters: { type: 'object', properties: { repository: { type: 'string' }, decision: { type: 'string', enum: ['updated', 'unchanged'] }, reason: { type: 'string' }, references: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 20 } }, required: ['repository', 'decision', 'reason', 'references'], additionalProperties: false } }, prepare: async () => ({ scope: 'context-reconciliation' }), execute: async (args, _prepared, context) => maintenance ? maintenance.reconcile(args, context) : Promise.reject(new SafeToolError('Context maintenance is unavailable.')) });
}

import { ToolProgressReporter } from '../core/tool-progress';
import { observedSources } from './observed-sources';
import type { TaskContextMemory } from './task-context-memory';
import type { ContextMaintenance } from './context-maintenance';
import { registerContextReconciliation } from './context-maintenance';
import { createHash } from 'crypto';
import { researchDraft, validateResearchAreas, contextCoverage } from './research-draft';
import { toolOperation } from '../../../common/task-service';
import { resourceAccess, scopeAccess } from '../core/tool-access';
import { Task } from '../../../common/task-service';
import { ProjectContextIndex } from '../../../common/project-context';
import { HarnessStore, ToolContext, ToolDefinition, ToolExecutor, ToolRegistry } from '../core/contracts';
import { SafeToolError } from './file-tools';
import { resolveRepositoryTarget } from './repository-tools';
import { ProjectMemory } from './project-memory';
import { WorkflowOperationAccess } from '../core/workflow-features';

function keys(args: Record<string, unknown>, expected: string[]): void {
    if (Object.keys(args).length !== expected.length || expected.some(key => !(key in args))) throw new SafeToolError('Invalid project context parameters.');
}
export { observedSources } from './observed-sources';

interface Dependencies {
    memory: ProjectMemory; store: HarnessStore; taskMemory?: TaskContextMemory; maintenance?: ContextMaintenance;
    index(project: string, signal: AbortSignal, repositories?: readonly string[]): Promise<ProjectContextIndex>;
    analyze(project: string, repository: string): Promise<Task>;
    workflow?: WorkflowOperationAccess;
}
class MemoryExecutor implements ToolExecutor {
    get progress(): ToolProgressReporter | undefined {
        if (this.concurrency !== 'parallel-read') return undefined;
        return { observe: (args, _prepared, result) => {
            const stable = (value: unknown): unknown => Array.isArray(value) ? value.map(stable) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'updatedAt').map(([key, item]) => [key, stable(item)])) : value;
            return { request: args, value: stable(JSON.parse(result)) };
        } };
    }

    get access() {
        const publish = this.definition.name === 'context_publish';
        const execute = this.definition.name === 'repository_analyze';
        const write = publish || ['context_plan', 'context_stage'].includes(this.definition.name);
        const access = scopeAccess({ [publish ? 'project-context-publish' : 'project-context']: 'allow' }, undefined, execute ? ['execute', 'write', 'network'] : write ? ['write'] : ['read']);
        return execute ? access : resourceAccess(access, args => [{ type: publish ? 'project-context' : write ? 'task-state' : 'project-context', id: String(args.repository || 'project'), change: write ? 'update' : 'read' }]);
    }
    constructor(readonly definition: ToolDefinition, private readonly prepareFn: (args: Record<string, unknown>, context: ToolContext) => Promise<Record<string, unknown>>, private readonly executeFn: (args: Record<string, unknown>, context: ToolContext) => Promise<string>, readonly available?: (context: ToolContext) => boolean, readonly concurrency?: 'parallel-read') { }
    prepare(args: Record<string, unknown>, context: ToolContext): Promise<Record<string, unknown>> { return this.prepareFn(args, context); }
    execute(args: Record<string, unknown>, _prepared: Record<string, unknown>, context: ToolContext): Promise<string> { return this.executeFn(args, context); }
}
const topicId = { type: 'string', maxLength: 96, pattern: '^[a-z][a-z0-9-]*(?:/[a-z][a-z0-9-]*){0,3}$', description: 'Topic or inventory area ID, such as services/market or capabilities/backtesting.' };
export function registerMemoryTools(registry: ToolRegistry, dependencies: Dependencies): void {
    const { memory, store } = dependencies;
    registerContextReconciliation(registry, dependencies.maintenance);
    const scope = async () => ({ scope: 'project-context' });
    const indexArgs = (args: Record<string, unknown>) => { if (Object.keys(args).some(key => !['repository', 'offset', 'query'].includes(key))) throw new SafeToolError('Use repository, offset and optional query.'); if (typeof args.repository !== 'string' || !Number.isInteger(args.offset) || Number(args.offset) < 0 || Number(args.offset) > 10000) throw new SafeToolError('Specify a repository ID (or empty string) and an offset starting at 0.'); };
    registry.register(new MemoryExecutor({ name: 'context_index', description: 'Discover saved project/repository context. Returns short summaries and topic IDs with when-to-use hints, never all topic bodies. Use repository empty string for the project or an ID to see its topics. Pages contain 10 repositories, or 10 matching topic links for a selected repository. Search by query before loading card bodies.', parameters: { type: 'object', properties: { repository: { type: 'string' }, offset: { type: 'integer', minimum: 0 }, query: { type: 'string', maxLength: 200, description: 'Find services, modules or capabilities by topic ID, title or when-to-use text.' } }, required: ['repository', 'offset'], additionalProperties: false } }, async args => { indexArgs(args); return scope(); }, async (args, context) => {
        indexArgs(args); let index = await dependencies.index(context.projectPath, context.signal, args.repository ? [String(args.repository)] : undefined);
        if (args.repository) index = { ...index, repositories: index.repositories.filter(repo => repo.id === args.repository) };
        if (dependencies.taskMemory && context.taskId && context.purpose !== 'repository-analysis') index = await dependencies.taskMemory.index(index, context);
        const offset = Number(args.offset); const query = typeof args.query === 'string' ? args.query.toLowerCase().trim() : '';
        if (args.query !== undefined && (typeof args.query !== 'string' || args.query.length > 200)) throw new SafeToolError('Use a short topic query.');
        if (args.repository) {
            const repo = index.repositories.find(repo => repo.id === args.repository); if (!repo) throw new SafeToolError('This repository is not connected.');
            const topics = (repo.context?.topics || []).filter(topic => !query || `${topic.id} ${topic.title} ${topic.summary} ${topic.whenToUse}`.toLowerCase().includes(query));
            return JSON.stringify({ repository: repo.id, summary: repo.context?.summary, generation: repo.context?.generation, scope:repo.context?.scope||'project', freshness:repo.context?.freshness, note:repo.context?.note, topicCount: repo.context?.topics.length || 0, topics: topics.slice(offset, offset + 10), nextOffset: offset + 10 < topics.length ? offset + 10 : null, ...(repo.context?.coverage ? { coverage: { total: repo.context.coverage.areas.length, covered: repo.context.coverage.covered, unverified: repo.context.coverage.unverified, pending: repo.context.coverage.pending } } : {}) });
        }
        const all = index.repositories.filter(repo => !query || `${repo.id} ${repo.context?.summary || ''}`.toLowerCase().includes(query));
        return JSON.stringify({ project: index.project, overview: index.overview, repositories: all.slice(offset, offset + 10).map(repo => ({ id: repo.id, ...(repo.context ? { context: { summary: repo.context.summary, generation: repo.context.generation, freshness: repo.context.freshness, scope:repo.context.scope||'project', topicCount: repo.context.topics.length } } : {}), job: repo.job ? { taskId: repo.job.taskId, state: repo.job.state, error: repo.job.error } : undefined })), nextOffset: offset + 10 < all.length ? offset + 10 : null });
    }, undefined, 'parallel-read'));
    const getArgs = (args: Record<string, unknown>) => { keys(args, 'source' in args ? ['repository', 'topics', 'source'] : ['repository', 'topics']); if (args.source !== undefined && !['effective', 'published', 'draft'].includes(String(args.source))) throw new SafeToolError('Choose published or draft context.'); if (typeof args.repository !== 'string' || !Array.isArray(args.topics)) throw new SafeToolError('Specify a repository and one or two topic IDs.'); };
    registry.register(new MemoryExecutor({ name: 'context_get', description: 'Retrieve only one or two relevant architecture-memory topics. Contains concise observations, existing implementation examples, source references and freshness information. Never loads all context pages. Verify current code before making changes; saved observations are not policy.', parameters: { type: 'object', properties: { repository: { type: 'string' }, topics: { type: 'array', items: topicId, minItems: 1, maxItems: 2 }, source: { type: 'string', enum: ['effective', 'published', 'draft'], description: 'Effective task context by default; published selects shared memory; draft reads are restricted to this repository research task.' } }, required: ['repository', 'topics'], additionalProperties: false } }, async args => { getArgs(args); return scope(); }, async (args, context) => {
        getArgs(args);
        if (args.source === 'draft') {
            if (context.purpose !== 'repository-analysis' || !context.taskId || args.repository !== context.repository || !Array.isArray(args.topics) || !args.topics.length || args.topics.length > 2) throw new SafeToolError('Draft reads belong only to their own repository analysis and return at most two cards.');
            const draft = researchDraft(store, context.taskId, String(args.repository));
            const selected = (args.topics as string[]).map(id => { const topic = draft.topics.find(topic => topic.id === id); if (!topic) throw new SafeToolError('This topic is not staged in the current research task.'); return topic; });
            return JSON.stringify({ repository: args.repository, draft: true, topics: selected });
        }
        return JSON.stringify(dependencies.taskMemory && context.taskId && context.purpose !== 'repository-analysis' && args.source !== 'published' ? await dependencies.taskMemory.get(String(args.repository), args.topics as string[], context) : await memory.get(context.projectPath, String(args.repository), args.topics as string[], context.signal));
    }, undefined, 'parallel-read'));
    const analyzeArgs = async (args: Record<string, unknown>, context: ToolContext) => { keys(args, ['repository']); await resolveRepositoryTarget({ repository: args.repository, path: '.', offset: 0 }, context); return { scope: 'project-context' }; };
    registry.register(new MemoryExecutor({ name: 'repository_analyze', description: 'Start or reuse a background system research job for a connected repository. It samples architecture and existing patterns, then saves bounded, evidence-backed topic cards for future tasks. Returns a job ID immediately. System jobs do not appear in the user task list. Use when the user requests repository research or persistent architecture context; do not claim the map is ready until context_index reports it.', parameters: { type: 'object', properties: { repository: { type: 'string' } }, required: ['repository'], additionalProperties: false } }, analyzeArgs, async (args, context) => { await analyzeArgs(args, context); const task = await dependencies.analyze(context.projectPath, String(args.repository)); return JSON.stringify({ jobId: task.id, repository: task.repository, state: task.state, note: 'Research runs in the background. Follow progress in Project context or inspect context_index later.' }); }, context => context.purpose !== 'repository-analysis'));
    const topicCardsSchema = { type: 'array', minItems: 1, maxItems: 8, items: { type: 'object', properties: {
        id: topicId, areas: { type: 'array', maxItems: 16, items: topicId, description: 'Inventory area IDs explained by this card.' }, title: { type: 'string' }, summary: { type: 'string' }, whenToUse: { type: 'string' },
        facts: { type: 'array', maxItems: 8, items: { type: 'object', properties: { text: { type: 'string' }, evidence: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 4 } }, required: ['text', 'evidence'], additionalProperties: false } },
        examples: { type: 'array', maxItems: 3, items: { type: 'object', properties: { purpose: { type: 'string' }, path: { type: 'string' }, symbol: { type: 'string', description: 'Existing implementation symbol, or empty string.' } }, required: ['purpose', 'path', 'symbol'], additionalProperties: false } },
        unknowns: { type: 'array', maxItems: 4, items: { type: 'string' } }
    }, required: ['id', 'title', 'summary', 'whenToUse', 'facts', 'examples', 'unknowns'], additionalProperties: false } };
    const publicationProperties = { repository: { type: 'string' },summary: { type: 'string' },expectedGeneration: { type: ['string', 'null'] },retire: { type: 'array', maxItems: 50, items: { type: 'object', properties: { topic: topicId, kind: { type: 'string', enum: ['fact', 'example', 'unknown'] }, key: { type: 'string' } }, required: ['topic', 'kind', 'key'], additionalProperties: false } } };
    const publication = (args: Record<string, unknown>, context: ToolContext) => {
        if (context.purpose !== 'repository-analysis' || !context.taskId || args.repository !== context.repository) throw new SafeToolError('Only the dedicated research task may publish its own repository map.');
        keys(args, ['repository', 'summary', 'expectedGeneration', 'retire']);
        const observed = observedSources(store, context.taskId, String(args.repository));
        const draft = researchDraft(store, context.taskId, String(args.repository));
        if (!draft.areas.length) throw new SafeToolError('Save the research inventory with context.plan before finalizing.');
        const value = memory.validate({ repository: args.repository, summary: args.summary, topics: draft.topics }, observed);
        const coverage = contextCoverage(draft.areas, value.topics);
        if (coverage?.pending) throw new SafeToolError(`Research is incomplete. Add evidence-backed cards or explicit unknowns for: ${coverage.areas.filter(area => area.status === 'pending').map(area => area.id).join(', ').slice(0, 2000)}.`);
        if (value.topics.some(topic => !topic.areas?.length || topic.areas.some(id => !draft.areas.some(area => area.id === id)))) throw new SafeToolError('Every staged card must reference current inventory areas.');
        return { observed, value, areas: draft.areas, coverage };
    };
    const publishExecutor = new MemoryExecutor({ name: 'context_publish', description: 'Finish research by atomically saving a compact repository map. Prose only, no copied code, no fences. Each fact and example must reference a file actually read in THIS research task. Evidence paths are repository-relative (for example go.mod) or the repositories/<id>/file paths returned by files.read; stored references are canonicalized. Finalize the staged inventory and architecture cards. All inventory areas must have evidence-backed coverage or explicitly documented unknowns. Keep cards focused with short summaries and precise when-to-use hints. Record unknowns instead of guessing. Typical topic IDs: architecture, modules, data, integration, patterns, testing, operations. Initial publication completes this research task. Refreshing existing memory requires reading affected saved topics, an exact expectedGeneration and explicit retirements for superseded entries. Starting repository analysis authorizes saving its final verified map. Initial analysis and refresh both publish automatically under the tool policy; never request another content approval.', parameters: { type: 'object', properties: publicationProperties, required: ['repository', 'summary', 'expectedGeneration', 'retire'], additionalProperties: false } }, async (args, context) => {
        const proposal = publication(args, context);
        const index = await memory.index(context.projectPath, context.signal, [String(args.repository)]); const existing = index.repositories.find(repo => repo.id === args.repository)?.context;
        if (existing) {
            if (args.expectedGeneration !== existing.generation || !Array.isArray(args.retire)) throw new SafeToolError('Read the current memory with context_get, then submit its expectedGeneration and explicit retirements (or an empty array).');
            const loaded = new Set<string>();
            for (const run of store.runs(context.taskId!)) for (const action of store.actions(run.id)) if (toolOperation(action) === 'context_get' && action.state === 'succeeded' && action.args.repository === args.repository && action.result) { try { const result = JSON.parse(action.result); if (result.generation === existing.generation) for (const topic of result.topics) loaded.add(topic.id); } catch { /* Not a current topic read. */ } }
            if (proposal.value.topics.some(topic => existing.topics.some(previous => previous.id === topic.id) && !loaded.has(topic.id))) throw new SafeToolError('Read the existing affected topics before refreshing them.');
        }

        return { scope: 'project-context-publish' };
    }, async (args, context) => {
        const proposal = publication(args, context);
        return JSON.stringify({ saved: true, ...await memory.publish(context.projectPath, proposal.value, proposal.observed, context.signal, 'expectedGeneration' in args ? { expectedGeneration: args.expectedGeneration as string | null, retire: args.retire as import('./project-memory').MemoryRetirement[] } : undefined, { revision: store.task(context.taskId!).repositoryRevision, areas: proposal.areas, replace: true }) });
    }, context => context.purpose === 'repository-analysis');
    registry.register(publishExecutor);
    const researchScope = (args: Record<string, unknown>, context: ToolContext) => {
        if (context.purpose !== 'repository-analysis' || !context.taskId || args.repository !== context.repository) throw new SafeToolError('Research drafts belong only to their own repository analysis task.');
        return { scope: 'project-context' };
    };
    const areaSchema = { type: 'object', additionalProperties: false, properties: { id: topicId, title: { type: 'string', maxLength: 120 }, kind: { type: 'string', enum: ['service', 'module', 'capability', 'cross-cutting'] }, paths: { type: 'array', minItems: 1, maxItems: 8, items: { type: 'string' } } }, required: ['id', 'title', 'kind', 'paths'] };
    registry.register(new MemoryExecutor({ name: 'context_plan', description: 'Record the discovered research inventory: every service, functional module, capability and cross-cutting concern. Use merge as new areas are discovered. Replace starts a fresh draft inventory and clears staged cards. This is task-local draft state, not published architecture memory.', parameters: { type: 'object', additionalProperties: false, properties: { repository: { type: 'string' }, mode: { type: 'string', enum: ['replace', 'merge'] }, areas: { type: 'array', minItems: 1, maxItems: 32, items: areaSchema } }, required: ['repository', 'mode', 'areas'] } }, async (args, context) => {
        keys(args, ['repository', 'mode', 'areas']); const scope = researchScope(args, context); if (!['replace', 'merge'].includes(String(args.mode))) throw new SafeToolError('Use replace or merge for the inventory.'); if (!Array.isArray(args.areas) || args.areas.length > 32) throw new SafeToolError('Plan at most 32 areas per batch; merge subsequent batches.'); validateResearchAreas(String(args.repository), args.areas); return scope;
    }, async args => JSON.stringify({ staged: true, areaIds: (args.areas as { id: string }[]).map(area => area.id), revision: createHash('sha256').update(JSON.stringify(args.areas)).digest('hex'), note: 'Inspect every area and stage its cards before final publication.' }), context => context.purpose === 'repository-analysis'));
    registry.register(new MemoryExecutor({ name: 'context_stage', description: 'Stage 1–8 focused architecture cards for inventory areas. Use stable hierarchical IDs such as services/market, modules/trading-bots or capabilities/backtesting. Record responsibilities, behavior, dependencies, data/events/contracts, extension patterns and evidence. Reusing an ID replaces that draft card. During refresh, revalidate all saved topics before staging new ones. Explicitly retire obsolete topics with retiredTopics [{id,reason}]. No intermediate draft enters project memory.', parameters: { type: 'object', additionalProperties: false, properties: { repository: { type: 'string' }, topics: {...topicCardsSchema,minItems:0}, retiredTopics: {type:'array',maxItems:8,items:{type:'object',properties:{id:topicId,reason:{type:'string',minLength:20,maxLength:500}},required:['id','reason'],additionalProperties:false}} }, required: ['repository', 'topics'] } }, async (args, context) => {
        keys(args, 'retiredTopics' in args ? ['repository','topics','retiredTopics'] : ['repository', 'topics']); const scope = researchScope(args, context); const draft = researchDraft(store, context.taskId!, String(args.repository));
        const existing = (await memory.index(context.projectPath,context.signal,[String(args.repository)])).repositories.find(repo=>repo.id===args.repository)?.context;
        const retired = args.retiredTopics as {id:string;reason:string}[] || [];
        if(!Array.isArray(args.topics)||!Array.isArray(retired)||args.topics.length+retired.length<1||args.topics.length+retired.length>8||retired.some(item=>!item||!existing?.topics.some(topic=>topic.id===item.id)||typeof item.reason!=='string'||item.reason.trim().length<20||item.reason.length>500))throw new SafeToolError('Stage or explicitly retire 1–8 topics per batch; retired topics need a current saved ID and concrete reason.');
        const loaded = new Set<string>();
        if(existing)for(const run of store.runs(context.taskId!))for(const action of store.actions(run.id))if(toolOperation(action)==='context_get'&&action.state==='succeeded'&&action.args.repository===args.repository&&action.result){try{const result=JSON.parse(action.result);if(result.generation===existing.generation)for(const topic of result.topics)loaded.add(topic.id);}catch{/* Not a saved-topic read. */}}
        const checked=new Set([...draft.topics.map(topic=>topic.id),...draft.retiredTopics,...(args.topics as {id:string}[]).map(topic=>topic.id),...retired.map(topic=>topic.id)]);
        if(existing&&((args.topics as {id:string}[]).some(topic=>!existing.topics.some(old=>old.id===topic.id))&&existing.topics.some(topic=>!checked.has(topic.id))))throw new SafeToolError('First revalidate saved topics: restage retained/revised cards or explicitly retire obsolete ones. Discover and stage new topics after the existing map is checked.');
        if(existing&&[...(args.topics as {id:string}[]).filter(topic=>existing.topics.some(old=>old.id===topic.id)),...retired].some(topic=>!loaded.has(topic.id)))throw new SafeToolError('Read the current saved topic before revalidating or retiring it.');
        const value = (args.topics as unknown[]).length ? memory.validate({ repository: args.repository, summary: 'Research draft.', topics: args.topics }, observedSources(store, context.taskId!, String(args.repository))) : {topics:[]};
        if (!Array.isArray(args.topics) || args.topics.length > 8 || value.topics.some(topic => !topic.areas?.length || topic.areas.some(id => !draft.areas.some(area => area.id === id)))) throw new SafeToolError('Stage at most eight cards, each linked to inventory area IDs from context.plan.');
        return scope;
    }, async args => JSON.stringify({ staged: true, topicIds: (args.topics as { id: string }[]).map(topic => topic.id), retiredTopics:args.retiredTopics||[],revision: createHash('sha256').update(JSON.stringify(args)).digest('hex') }), context => context.purpose === 'repository-analysis'));
    registry.register(new MemoryExecutor({ name: 'context_progress', description: 'Read paged task-local inventory coverage and staged card IDs without replaying research history or loading card bodies. Pending areas prevent final publication; unverified areas remain explicitly visible.', parameters: { type: 'object', additionalProperties: false, properties: { repository: { type: 'string' }, offset: { type: 'integer', minimum: 0 } }, required: ['repository', 'offset'] } }, async (args, context) => { keys(args, ['repository', 'offset']); if (!Number.isInteger(args.offset) || Number(args.offset) < 0) throw new SafeToolError('Use offset starting at zero.'); return researchScope(args, context); }, async (args, context) => {
        const draft = researchDraft(store, context.taskId!, String(args.repository)); const coverage = contextCoverage(draft.areas, draft.topics); const offset = Number(args.offset);
        return JSON.stringify({ totalAreas: coverage.areas.length, totalCards: draft.topics.length, retiredTopics:draft.retiredTopics, covered: coverage.covered, unverified: coverage.unverified, pending: coverage.pending, areas: coverage.areas.slice(offset, offset + 20), nextOffset: offset + 20 < coverage.areas.length ? offset + 20 : null });
    }, context => context.purpose === 'repository-analysis'));

    const updateArgs = async (args: Record<string, unknown>, context: ToolContext) => {
        keys(args, ['repository', 'summary', 'topics', 'expectedGeneration', 'retire', 'reason']);
        if (!context.taskId || context.purpose === 'repository-analysis' || typeof args.reason !== 'string' || args.reason.trim().length < 20 || args.reason.length > 1000 || (args.expectedGeneration !== null && (typeof args.expectedGeneration !== 'string' || !/^[a-f0-9-]{36}$/.test(args.expectedGeneration))) || !Array.isArray(args.retire)) throw new SafeToolError('Explain the durable architectural change and provide the generation you read, explicit retirements and affected topics.');
        if (store.task(context.taskId).workflow) { if (!dependencies.workflow) throw new SafeToolError('Workflow authorization is unavailable.'); await dependencies.workflow.authorize(context, 'memory-update'); }
        await resolveRepositoryTarget({ repository: args.repository, path: '.', offset: 0 }, context);
        if (args.expectedGeneration !== null) {
            const loaded = new Set<string>();
            for (const run of store.runs(context.taskId)) for (const action of store.actions(run.id)) if (toolOperation(action) === 'context_get' && action.state === 'succeeded' && action.args.repository === args.repository && action.result) {
                try { const result = JSON.parse(action.result); if (result.generation === args.expectedGeneration) for (const topic of result.topics) loaded.add(topic.id); } catch { /* Not a usable current topic read. */ }
            }
            const existingIds = new Set((await memory.index(context.projectPath, context.signal, [String(args.repository)])).repositories.find(repo => repo.id === args.repository)?.context?.topics.map(topic => topic.id) || []);
            if (!Array.isArray(args.topics) || args.topics.some(topic => existingIds.has(topic.id) && !loaded.has(topic.id))) throw new SafeToolError('Read each existing affected topic with context_get before proposing an update.');
        }
        const observed = observedSources(store, context.taskId, String(args.repository));
        memory.validate(args, observed); return observed;
    };
    registry.register({ workflowOperations: ['memory-update'], access: resourceAccess(scopeAccess({ 'project-context-update': 'allow' }, undefined, ['write']), args => [{ type: 'project-context', id: String(args.repository), change: 'update' }]), definition: { name: 'context_update', description: 'Stage a minimal, source-backed task architecture update under the configured policy. Unmerged knowledge stays task-local; reconcile it through the kernel before completing work. Read the affected current topics first. Send only new/changed code-backed facts; existing facts/topics are preserved and deduplicated. Explicitly retire obsolete facts (exact text), examples (path#symbol) or unknowns before consolidation. expectedGeneration is from context_get, null only for an unscanned repository. Reason explains why the change matters for future tasks. Never store tests run, logs, observations about this execution, task history or intermediate plans. If nothing durable changed, use context.reconcile with a concrete unchanged reason and current source evidence.', parameters: { type: 'object', properties: { ...publicationProperties, topics: topicCardsSchema, expectedGeneration: { type: ['string', 'null'] }, retire: { type: 'array', maxItems: 50, items: { type: 'object', properties: { topic: topicId, kind: { type: 'string', enum: ['fact', 'example', 'unknown'] }, key: { type: 'string' } }, required: ['topic', 'kind', 'key'], additionalProperties: false } }, reason: { type: 'string' } }, required: ['repository', 'summary', 'topics', 'expectedGeneration', 'retire', 'reason'], additionalProperties: false } }, available: context => !!context.taskId && context.purpose !== 'repository-analysis', prepare: async (args, context) => { await updateArgs(args, context); return { scope: 'project-context-update', proposal: JSON.stringify(args), ...(dependencies.taskMemory ? {...await dependencies.taskMemory.prepare(args,context),review:{kind:'capability',title:'Update task context',target:String(args.repository),summary:String(args.reason),payload:{topics:args.topics,retire:args.retire},warning:'This stages task-local architecture knowledge. Shared project memory changes only after source verification on the base branch.'}} : {}) }; }, execute: async (args, prepared, context) => {
        if (prepared.proposal !== JSON.stringify(args)) throw new SafeToolError('The reviewed memory proposal changed. Request a new review.');
        const observed = await updateArgs(args, context);
        if (dependencies.taskMemory) return JSON.stringify(await dependencies.taskMemory.stage(args,prepared,context));
        return JSON.stringify(await memory.publish(context.projectPath, args, observed, context.signal, { expectedGeneration: args.expectedGeneration as string | null, retire: args.retire as import('./project-memory').MemoryRetirement[] }));
    } });
}

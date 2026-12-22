import { ContextArea, ContextCoverage, ContextLimits, ContextTopic, isContextTopicId } from '../../../common/project-context';
import { toolOperation } from '../../../common/task-service';
import { HarnessStore } from '../core/contracts';
import { SafeToolError } from './file-tools';

export function canonicalContextPath(repository: string, value: unknown): string {
    if (typeof value !== 'string' || !value || value.length > 512 || /[\\\0\r\n:]/.test(value) || value.startsWith('/') || value.split('/').some(part => !part || part === '.' || part === '..')) throw new SafeToolError('Use repository-relative paths without traversal.');
    const prefix = `repositories/${repository}/`;
    if (value.startsWith('repositories/') && !value.startsWith(prefix)) throw new SafeToolError('A research area cannot reference another repository.');
    return value.startsWith(prefix) ? value : prefix + value;
}
export function validateResearchAreas(repository: string, value: unknown): ContextArea[] {
    if (!Array.isArray(value) || !value.length || value.length > ContextLimits.topics) throw new SafeToolError('Provide a bounded inventory of services, modules, capabilities and cross-cutting concerns.');
    const ids = new Set<string>();
    return value.map(area => {
        if (!area || !isContextTopicId(area.id) || ids.has(area.id) || typeof area.title !== 'string' || !area.title.trim() || area.title.length > 120 || !['service', 'module', 'capability', 'cross-cutting'].includes(area.kind) || !Array.isArray(area.paths) || !area.paths.length || area.paths.length > 8) throw new SafeToolError('Every research area needs a unique ID, short title, kind and 1–8 source roots.');
        ids.add(area.id);
        return { id: area.id, title: area.title.trim(), kind: area.kind, paths: [...new Set(area.paths.map((path: unknown) => canonicalContextPath(repository, path)))] as string[] };
    });
}
/** Drafts use the existing successful action journal; no parallel transcript or intermediate architecture files. */
export function researchDraft(store: HarnessStore, taskId: string, repository: string): { areas: ContextArea[]; topics: ContextTopic[]; retiredTopics: string[] } {
    const areas = new Map<string, ContextArea>(); const topics = new Map<string, ContextTopic>(); const retired = new Set<string>();
    for (const run of store.runs(taskId)) for (const action of store.actions(run.id)) {
        if (action.state !== 'succeeded' || action.args.repository !== repository) continue;
        if (toolOperation(action) === 'context_plan') {
            if (action.args.mode === 'replace') { areas.clear(); topics.clear(); retired.clear(); }
            for (const area of validateResearchAreas(repository, action.args.areas)) areas.set(area.id, area);
        } else if (toolOperation(action) === 'context_stage') {
            for (const item of action.args.retiredTopics as {id:string}[] || []) { retired.add(item.id); topics.delete(item.id); }
            for (const topic of action.args.topics as ContextTopic[]) { retired.delete(topic.id); topics.set(topic.id, { ...topic, facts: topic.facts.map(fact => ({ ...fact, evidence: fact.evidence.map(path => canonicalContextPath(repository, path)) })), examples: topic.examples.map(example => ({ ...example, path: canonicalContextPath(repository, example.path) })) }); }
        }
    }
    if (areas.size > ContextLimits.topics || topics.size > ContextLimits.topics) throw new SafeToolError('Research draft exceeds its storage capacity. Consolidate overlapping entries.');
    return { areas: [...areas.values()], topics: [...topics.values()], retiredTopics: [...retired] };
}
export function contextCoverage(areas: ContextArea[], topics: ContextTopic[]): ContextCoverage {
    const result = areas.map(area => {
        const matching = topics.filter(topic => topic.areas?.includes(area.id));
        const evidence = matching.flatMap(topic => topic.facts.flatMap(fact => fact.evidence));
        const covered = area.paths.every(root => evidence.some(path => path === root || path.startsWith(root + '/')));
        const partialEvidence = area.paths.some(root => evidence.some(path => path === root || path.startsWith(root + '/')));
        const canBeUnverified = matching.some(topic => topic.unknowns.length) && (partialEvidence || area.kind === 'cross-cutting');
        const status = covered ? 'covered' as const : canBeUnverified ? 'unverified' as const : 'pending' as const;
        return { ...area, status, topics: matching.map(topic => topic.id) };
    });
    return { areas: result, covered: result.filter(area => area.status === 'covered').length, unverified: result.filter(area => area.status === 'unverified').length, pending: result.filter(area => area.status === 'pending').length };
}

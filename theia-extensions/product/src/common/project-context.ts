export const ContextTopics = ['architecture', 'modules', 'data', 'integration', 'patterns', 'testing', 'operations', 'services', 'capabilities'] as const;
export type ContextTopicId = string;
export const ContextLimits = { topics: 256, sources: 1024, generationBytes: 4 * 1024 * 1024, cardCharacters: 4500 } as const;
export function isContextTopicId(value: unknown): value is string { return typeof value === 'string' && value.length <= 96 && /^[a-z][a-z0-9-]*(?:\/[a-z][a-z0-9-]*){0,3}$/.test(value); }
export interface ContextArea { id: string; title: string; kind: 'service' | 'module' | 'capability' | 'cross-cutting'; paths: string[]; }
export interface ContextResearchProgress { areas: number; covered: number; unverified: number; pending: number; cards: number; }
export interface ContextCoverage { areas: (ContextArea & { status: 'covered' | 'unverified' | 'pending'; topics: string[] })[]; covered: number; unverified: number; pending: number; }

export interface ContextFact { text: string; evidence: string[]; }
export interface ContextExample { purpose: string; path: string; symbol: string; }
export interface ContextTopic { areas?: string[]; id: ContextTopicId; title: string; summary: string; whenToUse: string; facts: ContextFact[]; examples: ContextExample[]; unknowns: string[]; }
export interface ContextTopicLink { areas?: string[]; id: ContextTopicId; title: string; summary: string; whenToUse: string; }
export interface ContextSource { path: string; digest: string; }
export interface RepositoryContext {
    scope?: 'task' | 'project';
    repository: string; summary: string; generation: string; updatedAt: number; revision: string; dirty: boolean;
    coverage?: ContextCoverage; topics: ContextTopicLink[]; freshness: 'current' | 'changed' | 'unknown'; note?: string;
    job?: { taskId: string; state: string; error?: string; progress?: ContextResearchProgress };
}
export interface ProjectContextIndex { project: string; overview: string; repositories: { id: string; context?: RepositoryContext; job?: { taskId: string; state: string; error?: string; progress?: ContextResearchProgress; review?: { actionId: string; interactionId: string; proposal: Record<string, unknown> } } }[]; }
export interface ContextSelection { scope?: 'task' | 'project'; repository: string; generation?: string; summary: string; revision: string; updatedAt: number; freshness: 'current' | 'changed' | 'unknown'; note?: string; topics: ContextTopic[]; sources: ContextSource[]; }

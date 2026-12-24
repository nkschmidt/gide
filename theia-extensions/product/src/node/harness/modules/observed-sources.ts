import { repositoryContextActions } from './repository-context-actions';
import { fileReadResults } from '../../../common/file-read-result';
import { Action, toolOperation } from '../../../common/task-service';
import { HarnessStore } from '../core/contracts';
import { ObservedSource } from './project-memory';

/** Verified source observations belong to the saved execution, not its UI projection. */
export function observedActionSources(action: Action, repository: string): ObservedSource[] {
    if (toolOperation(action) !== 'files_read' || action.state !== 'succeeded' || !action.result) return [];
    try {
        const prepared = action.prepared?.files as { inputPath: string; digest?: string; repository?: string }[] | undefined;
        return (fileReadResults(action.result) || []).flatMap(file => {
            const evidence = prepared?.find(entry => entry.inputPath === file.path && entry.repository === repository);
            return !file.error && typeof file.content === 'string' && evidence?.digest && file.path.startsWith(`repositories/${repository}/`)
                ? [{ path: file.path, content: file.content, digest: evidence.digest }] : [];
        });
    } catch { return []; /* Incomplete results cannot establish source evidence. */ }
}

export function observedSources(store: HarnessStore, taskId: string, repository: string): Map<string, ObservedSource> {
    const sources = new Map<string, ObservedSource>();
    for (const action of repositoryContextActions(store, taskId, repository)) {
        for (const source of observedActionSources(action, repository)) sources.set(source.path, source);
    }
    return sources;
}

export interface SourceEvidence { path: string; digest: string | null; }
/** Explicit evidence can describe content, metadata or verified absence; it cannot invent facts. */
export function observedActionEvidence(action: Action, repository: string): SourceEvidence[] {
    if (toolOperation(action) !== 'files_read' || action.state !== 'succeeded') return [];
    const prepared = action.prepared?.files as { inputPath: string; digest?: string | null; repository?: string; state?: string }[] | undefined;
    return (fileReadResults(action.result) || []).flatMap<SourceEvidence>(file => {
        const source = prepared?.find(item => item.inputPath === file.path && item.repository === repository);
        if (!source || file.error || !file.path.startsWith(`repositories/${repository}/`)) return [];
        if (source.digest === null && file.state === 'absent' && source.state === 'absent') return [{ path: file.path, digest: null }];
        return typeof source.digest === 'string' && file.digest === source.digest ? [{ path: file.path, digest: source.digest }] : [];
    });
}

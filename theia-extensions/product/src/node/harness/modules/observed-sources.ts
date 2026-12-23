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
    for (const run of store.runs(taskId)) for (const action of store.actions(run.id)) {
        for (const source of observedActionSources(action, repository)) sources.set(source.path, source);
    }
    return sources;
}

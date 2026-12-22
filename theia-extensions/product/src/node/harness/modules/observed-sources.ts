import { toolOperation } from '../../../common/task-service';
import { HarnessStore } from '../core/contracts';
import { ObservedSource } from './project-memory';
export function observedSources(store: HarnessStore, taskId: string, repository: string): Map<string, ObservedSource> {
    const sources = new Map<string, ObservedSource>();
    for (const run of store.runs(taskId)) for (const action of store.actions(run.id)) {
        if (toolOperation(action) !== 'files_read' || action.state !== 'succeeded' || !action.result) continue;
        try {
            const result = JSON.parse(action.result) as { files?: { path: string; content?: string; error?: string }[] };
            const prepared = action.prepared?.files as { inputPath: string; digest?: string; repository?: string }[] | undefined;
            for (const file of result.files || []) {
                const evidence = prepared?.find(entry => entry.inputPath === file.path && entry.repository === repository);
                if (!file.error && typeof file.content === 'string' && evidence?.digest && file.path.startsWith(`repositories/${repository}/`)) sources.set(file.path, { path: file.path, content: file.content, digest: evidence.digest });
            }
        } catch { /* Ignore old or incomplete result records; they cannot establish evidence. */ }
    }
    return sources;
}

import { HarnessStore } from '../core/contracts';
import { RepositoryRemoval } from '../../repositories/lifecycle';
const namespace = 'repository-context-boundaries';
/** Journal entries remain intact; only their eligibility as current connection evidence changes. */
export function repositoryContextActions(store: HarnessStore, taskId: string, repository: string) {
    const actions = store.runs(taskId).flatMap(run => store.actions(run.id));
    const marker = (store.task(taskId).maintenance?.[namespace] as Record<string, string> | undefined)?.[repository];
    if (!marker) return actions;
    const index = actions.findIndex(action => action.id === marker);
    return index < 0 ? [] : actions.slice(index + 1);
}
export function invalidateRepositoryContext(store: HarnessStore, event: RepositoryRemoval): void {
    for (const task of store.tasks(event.projectPath)) {
        const actions = store.runs(task.id).flatMap(run => store.actions(run.id)); const last = actions[actions.length - 1];
        if (!last) continue;
        task.maintenance = { ...task.maintenance, [namespace]: { ...task.maintenance?.[namespace] as object, [event.repository]: last.id } }; store.putTask(task);
    }
}

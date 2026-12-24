import { Task, TaskAcceptance } from '../../../common/task-service';
import { HarnessStore } from './contracts';
import { SafeToolError } from './tool-errors';
/** Task goals are durable across workflow runs; status never grants execution permission. */
export const acceptanceSchema = { type: 'array', maxItems: 40, description: 'Merge task-level acceptance outcomes by stable ID. Omitted criteria remain present. User goals are independent of this step Done criteria.', items: { type: 'object', properties: { id: { type: 'string', maxLength: 64 }, text: { type: 'string', maxLength: 400 }, status: { type: 'string', enum: ['open', 'met', 'not_verified', 'deferred'] }, explanation: { type: 'string', maxLength: 600 }, references: { type: 'array', maxItems: 10, items: { type: 'string' } } }, required: ['id', 'text', 'status', 'explanation', 'references'], additionalProperties: false } };
export function updateAcceptance(task: Task, value: unknown, store: HarnessStore): TaskAcceptance | undefined {
    if (value === undefined) return undefined;
    if (!Array.isArray(value) || value.length > 40) throw new SafeToolError('Provide at most 40 task acceptance updates.');
    const valid = new Set([...store.messageRecords(task.id).filter(item => item.role === 'user').map(item => item.id), ...store.runs(task.id).flatMap(run => store.actions(run.id)).filter(item => item.state === 'succeeded').map(item => item.id)]);
    const selected = new Set<string>(); const criteria = new Map((task.acceptance?.criteria || []).map(item => [item.id, item]));
    for (const item of value) {
        if (!item || Object.keys(item).sort().join(',') !== 'explanation,id,references,status,text' || typeof item.id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(item.id) || selected.has(item.id) || typeof item.text !== 'string' || !item.text.trim() || item.text.length > 400 || !['open', 'met', 'not_verified', 'deferred'].includes(item.status) || typeof item.explanation !== 'string' || item.explanation.length > 600 || !Array.isArray(item.references) || item.references.length > 10 || item.references.some((id: unknown) => typeof id !== 'string' || !valid.has(id)) || (item.status === 'met' && (!item.references.length || !item.explanation.trim()))) throw new SafeToolError('Acceptance updates require unique stable IDs, bounded text and valid successful-action or user-message references. Met requires evidence and an explanation.');
        selected.add(item.id); criteria.set(item.id, structuredClone(item));
    }
    if (criteria.size > 40) throw new SafeToolError('The task has too many acceptance criteria.');
    return { revision: (task.acceptance?.revision || 0) + 1, criteria: [...criteria.values()] };
}
/** Rework preserves the agreed goals while withdrawing stale success claims. */
export function invalidateAcceptance(task: Task, reason: string): void {
    if (!task.acceptance?.criteria.some(item => item.status === 'met')) return;
    task.acceptance = { revision: task.acceptance.revision + 1, criteria: task.acceptance.criteria.map(item => item.status === 'met' ? { ...item, status: 'not_verified', explanation: `Revalidation required after rework: ${reason}`.slice(0, 600) } : item) };
}

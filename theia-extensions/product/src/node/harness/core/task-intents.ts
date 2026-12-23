import { SafeToolError } from './tool-errors';
import { OperationAnalysis } from '../../../common/tool-policy';
import { Action, Task, TaskIntent } from '../../../common/task-service';
/** Installed task entry points own their instructions and validation, never RPC prompt text. */
export interface TaskIntentDefinition {
    id: string;
    title: string;
    workflowMode: 'chat' | 'auto';
    validate(data: Record<string, unknown>): Record<string, string>;
    instructions(task: Task): string;
    guidance?(task: Task): string;
    changes?(task: Task): IntentChangePolicy | undefined;
}
/** Resource semantics come from installed implementations, never model-provided declarations. */
export interface IntentChangePolicy {
    existingOnly?: readonly string[];
    inspectBeforeChange?: readonly string[];
    targets?: Readonly<Record<string, readonly string[]>>;
    requiredReads?: readonly { type: string; id: string }[];
}
export class TaskIntents {
    assertAction(task: Task, operation: OperationAnalysis, history: () => readonly Action[]): void {
        const policy = task.intent && this.definitions.get(task.intent.id)?.changes?.(task);
        if (!policy) return;
        const resources = operation.resources || [];
        if (resources.some(item => item.change === 'create' && policy.existingOnly?.includes(item.type)))
            throw new SafeToolError('This editing session updates existing resources. Read the existing definition and propose its revision instead of creating a replacement.');
        if (resources.some(item => item.change !== 'read' && policy.targets?.[item.type] && !policy.targets[item.type].includes(item.id)))
            throw new SafeToolError('This resource is outside the editing session targets.');
        const changing = operation.effects.some(effect => effect !== 'read');
        if (!changing) return;
        const reads = history().filter(action => action.state === 'succeeded').flatMap(action => action.operation?.resources || []).filter(item => item.change === 'read');
        for (const required of policy.requiredReads || []) {
            if (!reads.some(item => item.type === required.type && item.id === required.id))
                throw new SafeToolError(`Read the current ${required.type} definition (${required.id}) before making changes.`);
        }
        for (const resource of resources.filter(item => item.change !== 'read' && policy.inspectBeforeChange?.includes(item.type))) {
            if (!resource.revision || !reads.some(item => item.type === resource.type && item.id === resource.id && item.revision === resource.revision))
                throw new SafeToolError(`Read the current ${resource.type} definition (${resource.id}) and use its exact revision before proposing changes.`);
        }
    }

    private readonly definitions = new Map<string, TaskIntentDefinition>();
    register(definition: TaskIntentDefinition): void {
        if (!/^[a-z][a-z0-9-]{0,80}$/.test(definition.id) || this.definitions.has(definition.id)) throw new Error('Duplicate or invalid task intent.');
        this.definitions.set(definition.id, definition);
    }
    resolve(intent: TaskIntent): { intent: TaskIntent; title: string; workflowMode: 'chat' | 'auto' } {
        if (!intent || Object.keys(intent).some(key => !['id', 'data'].includes(key))) throw new Error('Invalid task intent.');
        const definition = this.definitions.get(intent.id);
        if (!definition) throw new Error('This task intent is not installed.');
        return { intent: { id: intent.id, data: definition.validate(intent.data || {}) }, title: definition.title, workflowMode: definition.workflowMode };
    }
    instructions(task: Task): string {
        const guidance = [...this.definitions.values()].map(item => item.guidance?.(task)).filter(Boolean);
        if (task.intent) {
            const definition = this.definitions.get(task.intent.id);
            if (!definition) throw new Error('This task intent is not installed.');
            definition.validate(task.intent.data || {});
            guidance.push(definition.instructions(task));
        }
        return guidance.join('\n');
    }
}

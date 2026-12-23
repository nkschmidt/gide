import { ToolDefinition, ToolExecutor, ToolRegistration } from './contracts';
import { SafeToolError } from './tool-errors';
export function methodsExecutor(name: string, description: string, methods: Record<string, ToolRegistration>): ToolExecutor {
    const definition: ToolDefinition = { name, description, parameters: { type: 'object', properties: { call: { anyOf: Object.entries(methods).map(([id, entry]) => ({ type: 'object', description:entry.executor.definition.description, properties: { method: { type: 'string', enum: [id] }, arguments: entry.executor.definition.parameters }, required: ['method','arguments'], additionalProperties: false })) } }, required: ['call'], additionalProperties: false } };
    return { definition, methods, workflowOperations: [...new Set(Object.values(methods).flatMap(item => item.executor.workflowOperations || []))], prepare: async()=>{throw new SafeToolError('Choose a declared method.');}, execute: async()=>{throw new SafeToolError('Choose a declared method.');} };
}

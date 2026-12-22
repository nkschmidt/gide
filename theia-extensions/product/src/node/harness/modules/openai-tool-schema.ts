import { ToolDefinition } from '../core/contracts';
/** Provider strict mode cannot represent optional object properties or open dictionaries.
 * Preserve the canonical tool contract instead of inventing nullable arguments for the engine.
 */
export function supportsStrictSchema(value: unknown): boolean {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const schema = value as Record<string, unknown>;
    if ('$ref' in schema || '$defs' in schema || 'definitions' in schema) return false;
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (types.includes('object') || 'properties' in schema) {
        const properties = schema.properties as Record<string, unknown> | undefined;
        if (schema.additionalProperties !== false || !properties || !Array.isArray(schema.required)) return false;
        const keys = Object.keys(properties);
        if (schema.required.length !== keys.length || keys.some(key => !(schema.required as unknown[]).includes(key)) || !Object.values(properties).every(supportsStrictSchema)) return false;
    }
    if (schema.items && !supportsStrictSchema(schema.items)) return false;
    for (const keyword of ['anyOf', 'oneOf', 'allOf']) if (schema[keyword] && (!Array.isArray(schema[keyword]) || !(schema[keyword] as unknown[]).every(supportsStrictSchema))) return false;
    return true;
}
export function openAiTools(tools: ToolDefinition[]): Record<string, unknown>[] {
    return tools.map(tool => ({ type: 'function', ...tool, strict: supportsStrictSchema(tool.parameters) }));
}

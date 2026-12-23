import { ToolDefinition } from '../core/contracts';
/** Provider strict mode cannot represent optional object properties or open dictionaries.
 * Preserve the canonical tool contract instead of inventing nullable arguments for the engine.
 */
export function supportsStrictSchema(value: unknown): boolean {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const schema = value as Record<string, unknown>;
    if (['$ref','$defs','definitions','oneOf','allOf','not','if','then','else','dependentRequired','dependentSchemas','patternProperties'].some(key=>key in schema)) return false;
    const types = Array.isArray(schema.type) ? schema.type : schema.type===undefined?[]:[schema.type];
    if(types.length===0&&!Array.isArray(schema.anyOf)||types.some(type=>!['object','array','string','number','integer','boolean','null'].includes(String(type))))return false;
    if(types.includes('array')&&!schema.items)return false;
    if (types.includes('object') || 'properties' in schema) {
        const properties = schema.properties as Record<string, unknown> | undefined;
        if (schema.additionalProperties !== false || !properties || !Array.isArray(schema.required)) return false;
        const keys = Object.keys(properties);
        if (schema.required.length !== keys.length || new Set(schema.required).size!==keys.length || keys.some(key => !(schema.required as unknown[]).includes(key)) || !Object.values(properties).every(supportsStrictSchema)) return false;
    }
    if (schema.items && !supportsStrictSchema(schema.items)) return false;
    if(schema.anyOf&&(!Array.isArray(schema.anyOf)||!schema.anyOf.length||!schema.anyOf.every(supportsStrictSchema)))return false;
    return true;
}
export function openAiTools(tools: ToolDefinition[]): Record<string, unknown>[] {
    return tools.map(tool => ({ type: 'function', ...tool, strict: supportsStrictSchema(tool.parameters) }));
}

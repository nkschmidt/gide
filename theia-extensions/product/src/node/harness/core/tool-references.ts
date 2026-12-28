import { methodRef } from '../../../common/tool-methods';
import { ToolContext, ToolRegistration } from './contracts';

/** Canonical installed identities for discovery and access requests, never execution aliases. */
export function capabilityReferences(entries: readonly ToolRegistration[], context: ToolContext): { function: string; id: string; references: string[] }[] {
    return entries.flatMap(entry => {
        if (entry.enabled === false || entry.executor.available && !entry.executor.available(context)) return [];
        const id = entry.manifestId || entry.executor.definition.name;
        const references = entry.executor.methods ? Object.entries(entry.executor.methods)
            .filter(([, child]) => child.enabled !== false && (!child.executor.available || child.executor.available(context)))
            .map(([method]) => methodRef(id, method)) : [id];
        return references.length ? [{ function: entry.executor.definition.name, id, references }] : [];
    });
}

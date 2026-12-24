import { createHash } from 'crypto';
import { AccessDecision } from '../../../common/tool-policy';
import { RiskFloors } from '../../../common/tool-risk';
import { BuiltinTemplate, builtinTemplates } from './tool-families';
import { ToolRegistry } from './contracts';
export interface InstalledToolDefinition extends BuiltinTemplate { revision: string; }
/** Definitions belong to the installed implementation; shared storage cannot replace them. */
export interface ToolDefinitionSource { list(): InstalledToolDefinition[]; get(id: string): InstalledToolDefinition | undefined; }
export interface ToolAccessSettings { policy: Record<string, AccessDecision>; minimumRisk?: RiskFloors; }
/** Shared settings contain access rules only, never schemas, descriptions or code bindings. */
export interface ToolAccessSettingsStore {
    read(scope: string, id: string): Promise<ToolAccessSettings>;
    write(scope: string, id: string, settings: ToolAccessSettings): Promise<void>;
}
export class RegistryToolDefinitions implements ToolDefinitionSource {
    constructor(private readonly registry: ToolRegistry) { }
    private describe(item: BuiltinTemplate): InstalledToolDefinition {
        const implementations = item.tool.implementation.executor === 'methods' ? (item.tool.implementation.configuration.methods as {implementation:{configuration:Record<string,unknown>}}[]).map(method => method.implementation.configuration) : [item.tool.implementation.configuration];
        const handlers = new Set(implementations.map(binding => String(binding.handler)));
        const contracts = this.registry.catalog().filter(entry => handlers.has(`${entry.module}/${entry.executor.definition.name}`)).map(entry => ({ module: entry.module, version: entry.version, approvalScope:entry.executor.approvalScope,approvalDelegation:entry.executor.approvalDelegation, definition: entry.executor.definition, access: entry.access.categories, concurrency: entry.executor.concurrency, interaction: entry.executor.interaction, turnControl: entry.executor.turnControl, batchControl: entry.executor.batchControl, workflowSupport: entry.executor.workflowSupport, workflowOperations: entry.executor.workflowOperations, constraints: entry.executor.policyConstraints, middleware: this.registry.middleware.resolve(entry.executor).map(({middleware,configuration})=>({id:middleware.id,version:middleware.version,configuration})) }));
        return { ...structuredClone(item), revision: createHash('sha256').update(JSON.stringify({ definition: item, contracts })).digest('hex') };
    }
    list(): InstalledToolDefinition[] { return builtinTemplates(this.registry).map(item => this.describe(item)); }
    get(id: string): InstalledToolDefinition | undefined { const item = builtinTemplates(this.registry).find(value => value.tool.id === id); return item ? this.describe(item) : undefined; }
}

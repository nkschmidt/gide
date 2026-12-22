import { AsyncLocalStorage } from 'async_hooks';
import { EnvironmentSnapshot } from '../../common/environment-service';
import { ToolDefinition } from '../harness/core/contracts';
import { KnownSecretMasker, LocalOutputProtection, OutputProtection } from '../harness/core/output-protection';
import { SafeToolError } from '../harness/modules/file-tools';
import { EnvironmentRepository } from './environment-repository';
export interface EnvironmentScope { locallyReviewed?: boolean; reviewedOutput?: boolean; snapshot: EnvironmentSnapshot; variables: NodeJS.ProcessEnv; secrets: string[]; mask(text: string): string; cleanOutput(text: string, signal: AbortSignal): Promise<string>; }
const storage = new AsyncLocalStorage<EnvironmentScope>();
export const currentEnvironment = (): EnvironmentScope | undefined => storage.getStore();
export function withLocalOutputReview<T>(operation: () => Promise<T>): Promise<T> { const scope = storage.getStore(); return scope ? storage.run({ ...scope, locallyReviewed: true }, operation) : operation(); }
export function publishReviewedOutput(operation: () => void): void { const scope=storage.getStore(); if(scope)storage.run({...scope,reviewedOutput:true},operation); else operation(); }
export class EnvironmentResolver {
    constructor(readonly repository: EnvironmentRepository, private readonly protection: OutputProtection = new LocalOutputProtection()) { }
    async instructions(project: string): Promise<string> { const profiles = (await this.repository.list(project)); return profiles.length ? '\nProject environments (values are private): ' + JSON.stringify(profiles.map(profile => ({ id: profile.id, name: profile.name, description: profile.description.slice(0,200), variableCount: profile.variables.length, hasSecrets: profile.variables.some(variable => variable.secret) }))) + '\nChoose the environment from the task context for EVERY tool call using the top-level environment field. All profiles are available. There is no default. Use environments.list with profile set to its ID for the complete variable catalog; an empty profile lists the profile index. Never ask for or print secret values. Use variable references in scripts/code. Choosing a profile does not itself need approval.' : ''; }
    async definitions(project: string, definitions: ToolDefinition[]): Promise<ToolDefinition[]> { const profiles = (await this.repository.list(project)); if (!profiles.length) return definitions; return definitions.map(definition => ({ ...definition, parameters: { ...definition.parameters, properties: { ...(definition.parameters.properties as object), environment: { type: 'string', enum: profiles.map(profile => profile.id), description: 'Project environment for this invocation. Choose from task context; no default.' } }, required: [...(definition.parameters.required as string[] || []), 'environment'] } })); }
    async run<T>(project: string, snapshot: EnvironmentSnapshot, signal: AbortSignal, operation: () => Promise<T>): Promise<T> {
        const resolved = await this.repository.resolve(project,snapshot); signal.throwIfAborted();
        if (Buffer.byteLength(JSON.stringify(resolved.variables)) > 24000) throw new SafeToolError('Resolved environment exceeds the portable 24 KiB budget.');
        const masker=new KnownSecretMasker(resolved.secrets); const mask=(text:string)=>masker.mask(text);
        const scope: EnvironmentScope = { snapshot, ...resolved, mask, cleanOutput: async (text, abort) => { const masked = mask(text); return snapshot.hasSecrets ? await this.protection.clean(masked,masker,abort) : masked; } };
        return storage.run(scope,operation);
    }
}

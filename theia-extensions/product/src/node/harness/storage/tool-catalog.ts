import { validRiskFloors } from '../../../common/tool-risk';
import { RegistryToolDefinitions, ToolDefinitionSource, ToolAccessSettingsStore } from '../core/tool-definitions';
import { FileToolAccessSettings } from './tool-access-settings';
import { methodTool } from '../../../common/tool-methods';
import { createHash } from 'crypto';
import { isDeepStrictEqual } from 'util';
import { mkdir, readdir, realpath } from 'fs/promises';
import { ProjectTool, SavedTool, ToolProblem } from '../../../common/project-tool-service';
import { ToolRegistry } from '../core/contracts';
import { ImplementationRegistry } from '../core/implementations';
import { SafeToolError } from '../modules/file-tools';
import { projectDirectory, readProjectText, writeProjectText } from './project-files';
import { projectMutations } from './mutation-queue';
export const toolDigest = (text: string) => createHash('sha256').update(text).digest('hex');
export function projectFunctionName(id: string): string { const name = 'project_' + id.replace(/[.-]/g, '_'); return name.length <= 64 ? name : name.slice(0, 53) + '_' + toolDigest(id).slice(0, 10); }
export const validToolId = (id: unknown): id is string => typeof id === 'string' && /^[a-z0-9][a-z0-9._-]{0,99}$/.test(id) && !id.includes('..');
export class ToolCatalogRepository {
    constructor(readonly implementations: ImplementationRegistry, private readonly registry: ToolRegistry, readonly definitions: ToolDefinitionSource = new RegistryToolDefinitions(registry), readonly accessSettings: ToolAccessSettingsStore = new FileToolAccessSettings()) { }
    builtin(id: string) { return this.definitions.get(id); }
    validate(value: unknown): ProjectTool {
        const t = value as ProjectTool;
        if (!t || Object.keys(t).filter(key => key !== 'minimumRisk').sort().join(',') !== 'description,id,implementation,name,policy,schemaVersion,toolName' || t.schemaVersion !== 2 || !validToolId(t.id) || typeof t.toolName !== 'string' || !/^[a-z][a-z0-9_]{0,63}$/.test(t.toolName)) throw new SafeToolError('Use schemaVersion 2, a stable tool ID and a valid function name.');
        if (typeof t.name !== 'string' || !t.name.trim() || t.name.length > 160 || typeof t.description !== 'string' || !t.description.trim() || t.description.length > 4000 || !t.implementation || Object.keys(t.implementation).sort().join(',') !== 'configuration,executor') throw new SafeToolError('Provide name, description and an implementation binding.');
        const provider = this.implementations.get(t.implementation.executor); const configuration = provider.validate(t.implementation.configuration); const access = provider.access(configuration); const categories = access.categories;
        const normalized = { ...t.policy };
        if (t.minimumRisk !== undefined && (!validRiskFloors(t.minimumRisk) || Object.keys(t.minimumRisk).some(key => !categories.some(category => category.id === key && category.riskAssessment)))) throw new SafeToolError('Minimum risk must map declared policy categories to low, medium or high.');
        const minimumRisk = t.minimumRisk === undefined ? undefined : { ...t.minimumRisk };
        const { minimumRisk: _risk, ...candidate } = { ...t, policy: normalized };
        if (!t.policy || typeof t.policy !== 'object' || Array.isArray(t.policy) || Object.entries(t.policy).some(([id, decision]) => !/^[a-z0-9][a-z0-9_-]{0,159}$/.test(id) || !['allow', 'ask', 'deny'].includes(decision)) || categories.some(category => !Object.prototype.hasOwnProperty.call(t.policy, category.id)) || Object.keys(t.policy).some(id => !categories.some(category => category.id === id))) throw new SafeToolError('Set Allow, Ask or Deny for every implementation policy category.');
        const builtin = this.builtin(t.id);
        if (builtin) {
            const { minimumRisk: _defaultRisk, ...definition } = builtin.tool;
            if (!isDeepStrictEqual({ ...candidate, policy: builtin.tool.policy }, definition) || Object.keys(normalized).length !== builtin.categories.length) {
                throw new SafeToolError('Only access rules can be changed for a built-in tool.');
            }
            return { ...builtin.tool, ...(minimumRisk !== undefined ? { minimumRisk } : {}), policy: normalized };
        }
        if (t.id.startsWith('builtin.') || this.definitions.list().some(item => item.tool.toolName === t.toolName) || this.registry.catalog().some(item => item.executor.definition.name === t.toolName)) throw new SafeToolError('That built-in ID or function name is reserved.');
        const result: ProjectTool = { schemaVersion: 2, id: t.id, toolName: t.toolName, name: t.name.trim(), description: t.description.trim(), implementation: { executor: t.implementation.executor, configuration }, ...(minimumRisk !== undefined ? { minimumRisk } : {}), policy: normalized };
        const limit=t.implementation.executor==='methods'?64000:32000; if (Buffer.byteLength(JSON.stringify(result, null, 2) + '\n') > limit) throw new SafeToolError(`Tool manifest exceeds the ${limit===64000?'64,000':'32,000'}-byte file limit.`); return result;
    }
    async project(project: string): Promise<string> { await mkdir(project, { recursive: true, mode: 0o700 }); const root = await realpath(project); await projectDirectory(root, ['tools'], true); if (!await readProjectText(root, [], 'ide-catalog.json')) await writeProjectText(root, [], 'ide-catalog.json', '{"schemaVersion":1,"kind":"ide-tool-catalog"}\n'); return root; }
    async initialize(project: string): Promise<void> { await this.project(project); }
    async list(project: string): Promise<{ tools: SavedTool[]; unavailable: ToolProblem[]; errors: string[] }> {
        project = await this.project(project); const errors: string[] = []; try { await this.initialize(project); } catch (error) { errors.push(error instanceof Error ? error.message : 'Tool initialization failed.'); }
        const tools: SavedTool[] = [];
        for (const installed of this.definitions.list()) { try { tools.push(await this.get(project, installed.tool.id)); } catch (error) { errors.push(error instanceof Error ? error.message : 'Installed tool access is unavailable.'); } }
        const unavailable: ToolProblem[] = [];
        for (const name of (await readdir(await projectDirectory(project, ['tools']))).filter(name => !name.startsWith('.') && !name.startsWith('builtin.') && name.endsWith('.json')).sort()) {
            const id = name.slice(0, -5); try { tools.push(await this.get(project, id)); }
            catch (error) { let text: string | undefined; let raw: ProjectTool | undefined; try { text = await readProjectText(project, ['tools'], name, 64000); raw = text ? JSON.parse(text) : undefined; } catch { /* Preserve unreadable files. */ } unavailable.push({ id, name: raw?.name || id, error: error instanceof Error ? error.message : 'Invalid tool', revision: text ? toolDigest(text) : undefined, tool: raw?.schemaVersion === 2 ? raw : undefined }); }
        }
        const counts = new Map<string, number>(); tools.forEach(item => counts.set(item.functionName, (counts.get(item.functionName) || 0) + 1));
        const unique = tools.filter(item => { if (counts.get(item.functionName) === 1) return true; unavailable.push({ id: item.tool.id, name: item.tool.name, tool: item.tool, revision: item.revision, error: 'Duplicate function name; conflicting tools are unavailable.' }); return false; });
        return { tools: unique, unavailable, errors };
    }
    async get(project: string, id: string): Promise<SavedTool> {
        if (!validToolId(id)) throw new SafeToolError('Invalid tool ID.');
        const installed = this.definitions.get(id);
        let tool: ProjectTool; let revision: string;
        if (installed) {
            const settings = await this.accessSettings.read(project, id);
            const keys = new Set(installed.categories.map(category => category.id));
            const policy = { ...installed.tool.policy, ...Object.fromEntries(Object.entries(settings.policy).filter(([key]) => keys.has(key))) };
            const minimumRisk = { ...installed.tool.minimumRisk, ...Object.fromEntries(Object.entries(settings.minimumRisk || {}).filter(([key]) => keys.has(key))) };
            tool = this.validate({ ...installed.tool, policy, ...(Object.keys(minimumRisk).length ? { minimumRisk } : {}) });
            revision = toolDigest(JSON.stringify({ installed: installed.revision, settings }));
        } else {
            if (id.startsWith('builtin.')) throw new SafeToolError('This tool is not installed in this IDE.');
            const text = await readProjectText(project, ['tools'], `${id}.json`, 64000); if (!text) throw new SafeToolError('Tool manifest is missing.');
            tool = this.validate(JSON.parse(text)); if (tool.id !== id) throw new SafeToolError('Tool ID must match its file name.'); revision = toolDigest(text);
        }
        return { tool, revision, functionName: tool.toolName, origin: installed ? 'builtin' : 'ide', workflowSupport: !!installed?.workflowSupport, categories: this.implementations.get(tool.implementation.executor).access(tool.implementation.configuration).categories };
    }
    async executable(project:string,id:string,method?:string):Promise<SavedTool>{const saved=await this.get(project,id);if(saved.tool.implementation.executor==='methods'){if(!method)throw new SafeToolError('Choose a tool method.');return methodTool(saved,method);}if(method)throw new SafeToolError('This tool has no methods.');return saved;}
    async save(project: string, value: ProjectTool, expectedRevision: string | null, options: { approveInstallation?: boolean } = {}): Promise<SavedTool> {
        project = await this.project(project); const tool = this.validate(value);
        return projectMutations.run(`manifests:${project}`, async () => {
            const installed = this.definitions.get(tool.id);
            if (installed) {
                const current = await this.get(project, tool.id);
                if (current.revision !== expectedRevision) throw new SafeToolError('Installed tool or access rules changed. Reload before saving.');
                const previous = await this.accessSettings.read(project, tool.id);
                const policy = { ...previous.policy }; const minimumRisk = { ...previous.minimumRisk };
                for (const category of installed.categories) {
                    if (tool.policy[category.id] === installed.tool.policy[category.id]) delete policy[category.id]; else policy[category.id] = tool.policy[category.id];
                    const level = tool.minimumRisk?.[category.id];
                    if (level === undefined || level === (installed.tool.minimumRisk?.[category.id] || 'low')) delete minimumRisk[category.id]; else minimumRisk[category.id] = level;
                }
                const next = { policy, ...(Object.keys(minimumRisk).length ? { minimumRisk } : {}) };
                if (!isDeepStrictEqual(previous, next)) await this.accessSettings.write(project, tool.id, next);
                return this.get(project, tool.id);
            }
            const previous = await readProjectText(project, ['tools'], `${tool.id}.json`, 64000); if ((previous === undefined ? null : toolDigest(previous)) !== expectedRevision) throw new SafeToolError('Tool changed. Reload before saving; nothing was overwritten.');
            for (const name of (await readdir(await projectDirectory(project, ['tools']))).filter(name => !name.startsWith('.') && !name.startsWith('builtin.') && name.endsWith('.json') && name !== `${tool.id}.json`)) { const text = await readProjectText(project, ['tools'], name, 64000); try { if (text && JSON.parse(text).toolName === tool.toolName) throw new SafeToolError('Another tool uses this function name.'); } catch (error) { if (error instanceof SafeToolError) throw error; } }
            await this.implementations.get(tool.implementation.executor).validateProject(tool, { projectPath: project, signal: AbortSignal.timeout(30000) }); if (options.approveInstallation) await this.implementations.get(tool.implementation.executor).approveInstallation?.(tool, { projectPath: project, signal: AbortSignal.timeout(30000) }); await writeProjectText(project, ['tools'], `${tool.id}.json`, JSON.stringify(tool, null, 2) + '\n'); return this.get(project, tool.id);
        });
    }
}

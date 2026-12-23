import { ToolDefinitionSource, ToolAccessSettingsStore } from '../core/tool-definitions';
import { access, readdir, realpath } from 'fs/promises';
import { join } from 'path';
import { createHash } from 'crypto';
import { isDeepStrictEqual } from 'util';
import { ProjectTool, SavedTool, ToolProblem } from '../../../common/project-tool-service';
import { ToolMethodSpec, methodTool } from '../../../common/tool-methods';
import { ToolRegistry } from '../core/contracts';
import { ImplementationRegistry } from '../core/implementations';
import { ToolCatalogRepository, toolDigest, validToolId } from './tool-catalog';
import { ProjectToolPolicyRepository } from './project-tool-policies';
import { projectDirectory, readProjectText } from './project-files';
import { projectMutations } from './mutation-queue';
import { SafeToolError } from '../modules/file-tools';
export { toolDigest, validToolId } from './tool-catalog';

/** A project view of the IDE catalog, composed with that project's explicit policy overrides. */
export class ProjectToolRepository {
    readonly catalog: ToolCatalogRepository;
    readonly policies: ProjectToolPolicyRepository;
    private catalogPath?: string;
    constructor(readonly implementations: ImplementationRegistry, registry: ToolRegistry, readonly root: string, definitions?: ToolDefinitionSource, accessSettings?: ToolAccessSettingsStore) {
        this.catalog = new ToolCatalogRepository(implementations, registry, definitions, accessSettings); this.policies = new ProjectToolPolicyRepository(root);
    }
    builtin(id: string) { return this.catalog.builtin(id); }
    validate(value: unknown): ProjectTool { return this.catalog.validate(value); }
    async project(project: string): Promise<string> { const root = await realpath(project); await access(join(root, 'project.theia-workspace')); return root; }
    async initialize(project: string): Promise<void> {
        project = await this.project(project); this.catalogPath = await this.catalog.project(this.root); await this.catalog.initialize(this.catalogPath);
    }
    private async view(project: string, id: string): Promise<SavedTool> {
        const saved = await this.catalog.get(this.root, id); const document = await this.policies.read(project);
        const defaultMinimumRisk = saved.tool.minimumRisk || {}; const riskOverrides = { ...document.minimumRisk?.[id] };
        const defaults = saved.tool.policy; const overrides = { ...document.tools[id] };
        const access = this.implementations.get(saved.tool.implementation.executor).access(saved.tool.implementation.configuration);
        const policyReviewRequired = Object.keys(overrides).some(key => !Object.prototype.hasOwnProperty.call(defaults, key)) || Object.keys(riskOverrides).some(key => !access.categories.some(category => category.id === key));
        const minimumRisk = { ...defaultMinimumRisk, ...riskOverrides };
        const tool = { ...saved.tool, ...(Object.keys(minimumRisk).length ? { minimumRisk } : {}), policy: policyReviewRequired ? Object.fromEntries(Object.keys(defaults).map(key => [key, 'deny' as const])) : { ...defaults, ...overrides } };
        const revision = toolDigest(JSON.stringify({ definition: saved.revision, overrides, riskOverrides }));
        const result: SavedTool = { ...saved, tool, revision, origin: this.builtin(id) ? 'builtin' : 'ide', defaultPolicy: { ...defaults }, defaultMinimumRisk, riskOverrides, policyOverrides: overrides, policyReviewRequired, definitionRevision: saved.revision, ...(!this.builtin(id) ? { definitionPath: join(this.root, 'tools', `${id}.json`) } : {}) };
        if (tool.implementation.executor === 'methods') result.methods = Object.entries(this.implementations.get('methods').registration(result).executor.methods!).map(([method, entry]) => ({ id: method, name: (tool.implementation.configuration.methods as ToolMethodSpec[]).find(item => item.id === method)!.name, description: entry.executor.definition.description.slice(0, 240), workflowSupport: !!entry.executor.workflowSupport }));
        return result;
    }
    /** Exact-content revision: no TTL or filesystem timestamp can conceal a policy edit. */
    async revision(project: string): Promise<string | undefined> {
        if (!this.catalogPath) return undefined;
        project = await this.project(project);
        const directory = await projectDirectory(this.root, ['tools']);
        const names = (await readdir(directory)).filter(name => !name.startsWith('.') && !name.startsWith('builtin.') && name.endsWith('.json') && validToolId(name.slice(0, -5))).sort();
        const hash = createHash('sha256');
        hash.update(JSON.stringify(this.catalog.definitions.list().map(item => ({id:item.tool.id,revision:item.revision}))));
        hash.update(JSON.stringify(await this.policies.read(project)));
        for (const item of this.catalog.definitions.list()) hash.update(JSON.stringify([item.tool.id, await this.catalog.accessSettings.read(this.root,item.tool.id)]));
        for (let start = 0; start < names.length; start += 32) {
            const values = await Promise.all(names.slice(start, start + 32).map(async name => [name, await readProjectText(this.root, ['tools'], name, 64000)]));
            hash.update(JSON.stringify(values));
        }
        return hash.digest('hex');
    }
    /** Fresh single-tool policy/definition read without reinitializing every installed tool. */
    async current(project: string, id: string): Promise<SavedTool> { return this.view(await this.project(project), id); }
    async get(project: string, id: string): Promise<SavedTool> { project = await this.project(project); await this.initialize(project); return this.view(project, id); }
    async list(project: string): Promise<{ tools: SavedTool[]; unavailable: ToolProblem[]; errors: string[] }> {
        project = await this.project(project); const errors: string[] = []; try { await this.initialize(project); } catch (error) { errors.push(error instanceof Error ? error.message : 'Tool catalog initialization failed.'); }
        const catalog = await this.catalog.list(this.root); const tools: SavedTool[] = []; const unavailable = [...catalog.unavailable];
        for (const saved of catalog.tools) try { tools.push(await this.view(project, saved.tool.id)); } catch (error) { unavailable.push({ id: saved.tool.id, name: saved.tool.name, error: error instanceof Error ? error.message : 'Invalid project policy.' }); }
        return { tools, unavailable, errors: [...errors, ...catalog.errors] };
    }
    async executable(project: string, id: string, method?: string): Promise<SavedTool> { const saved = await this.get(project, id); if (saved.tool.implementation.executor === 'methods') { if (!method) throw new SafeToolError('Choose a tool method.'); return methodTool(saved, method); } if (method) throw new SafeToolError('This tool has no methods.'); return saved; }
    async save(project: string, value: ProjectTool, expectedRevision: string | null, options: { approveInstallation?: boolean; policyScope?: 'project' | 'ide' } = {}): Promise<SavedTool> {
        project = await this.project(project); await this.initialize(project); const tool = this.validate(value);
        return projectMutations.run(`tool-view:${this.root}`, async () => {
            let saved: SavedTool | undefined; try { await this.catalog.get(this.root, tool.id); saved = await this.view(project, tool.id); } catch (error) { if (expectedRevision !== null) throw error; }
            if ((saved?.revision ?? null) !== expectedRevision) throw new SafeToolError('Tool or inherited policy changed. Reload before saving; nothing was overwritten.');
            const previousDefaults = saved?.defaultPolicy;
            const categories = this.implementations.get(tool.implementation.executor).access(tool.implementation.configuration).categories;
            const defaults = options.policyScope === 'ide' ? tool.policy : Object.fromEntries(categories.map(category => [category.id, previousDefaults?.[category.id] || category.defaultDecision]));
            const riskDefaults = options.policyScope === 'ide' ? tool.minimumRisk || {} : Object.fromEntries(categories.flatMap(category => {
                const level = saved?.defaultMinimumRisk?.[category.id] || category.defaultMinimumRisk;
                return level ? [[category.id, level]] : [];
            }));
            const definition = { ...tool, ...(Object.keys(riskDefaults).length || tool.minimumRisk ? { minimumRisk: riskDefaults } : {}), policy: defaults };
            const changed = !saved || !isDeepStrictEqual({ ...saved.tool, ...(Object.keys(riskDefaults).length || tool.minimumRisk ? { minimumRisk: riskDefaults } : {}), policy: defaults }, definition);
            if (options.policyScope === 'ide' || !this.builtin(tool.id) && (changed || options.approveInstallation)) await this.catalog.save(this.root, definition, saved?.definitionRevision ?? null, { approveInstallation: options.approveInstallation });
            if (options.policyScope !== 'ide') {
                const document = await this.policies.read(project); const overrides = Object.fromEntries(Object.entries(tool.policy).filter(([key, decision]) => defaults[key] !== decision || saved?.policyOverrides?.[key] === decision && saved.tool.policy[key] === decision));
                if (Object.keys(overrides).length) document.tools[tool.id] = overrides; else delete document.tools[tool.id];
                const floors = Object.fromEntries(Object.entries(tool.minimumRisk || {}).filter(([key, level]) => (riskDefaults[key] || 'low') !== level || saved?.riskOverrides?.[key] === level && saved.tool.minimumRisk?.[key] === level));
                document.minimumRisk ||= {};
                if (Object.keys(floors).length) document.minimumRisk[tool.id] = floors; else delete document.minimumRisk[tool.id];
                await this.policies.write(document);
            }
            return this.view(project, tool.id);
        });
    }
    async resetPolicy(project: string, id: string, expectedRevision: string): Promise<SavedTool> {
        project = await this.project(project); await this.initialize(project);
        return projectMutations.run(`tool-view:${this.root}`, async () => { const saved = await this.view(project, id); if (saved.revision !== expectedRevision) throw new SafeToolError('Tool policy changed. Reload before resetting it.'); const document = await this.policies.read(project); delete document.tools[id]; if (document.minimumRisk) delete document.minimumRisk[id]; await this.policies.write(document); return this.view(project, id); });
    }
}

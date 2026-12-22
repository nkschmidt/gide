import { access, lstat, readdir, realpath, rmdir, unlink } from 'fs/promises';
import { join } from 'path';
import { randomUUID } from 'crypto';
import { isDeepStrictEqual } from 'util';
import { ProjectTool, SavedTool, ToolProblem } from '../../../common/project-tool-service';
import { ToolMethodSpec, methodTool } from '../../../common/tool-methods';
import { ToolRegistry } from '../core/contracts';
import { ImplementationRegistry } from '../core/implementations';
import { ToolCatalogRepository, toolDigest, validToolId, projectFunctionName } from './tool-catalog';
import { ProjectToolPolicyRepository } from './project-tool-policies';
import { projectDirectory, readProjectText, writeProjectText } from './project-files';
import { projectMutations } from './mutation-queue';
import { SafeToolError } from '../modules/file-tools';
export { toolDigest, validToolId, projectFunctionName } from './tool-catalog';

/** A project view of the IDE catalog, composed with that project's explicit policy overrides. */
export class ProjectToolRepository {
    readonly catalog: ToolCatalogRepository;
    readonly policies: ProjectToolPolicyRepository;
    private catalogPath?: string;
    private readonly moves = new Map<string, readonly string[]>();
    private readonly unsubscribe: () => void;
    constructor(readonly implementations: ImplementationRegistry, private readonly registry: ToolRegistry, readonly root: string) {
        this.catalog = new ToolCatalogRepository(implementations, registry); this.policies = new ProjectToolPolicyRepository(root);
        this.unsubscribe = registry.onToolRelocation((project, references) => { if (project === this.catalogPath) for (const [old, next] of references) this.moves.set(old, next); });
    }
    close(): void { this.unsubscribe(); }
    builtin(id: string) { return this.catalog.builtin(id); }
    validate(value: unknown): ProjectTool { return this.catalog.validate(value); }
    async project(project: string): Promise<string> { const root = await realpath(project); await access(join(root, 'project.theia-workspace')); return root; }
    async initialize(project: string): Promise<void> {
        project = await this.project(project); this.catalogPath = await this.catalog.project(this.root); await this.catalog.initialize(this.catalogPath);
        await projectMutations.run(`tool-view:${this.root}`, async () => {
            let journal = JSON.parse(await readProjectText(this.root, [], 'relocations.json') || '{"revision":0,"references":{}}');
            if (this.moves.size) { for (const [old, next] of this.moves) journal.references[old] = next; journal.revision++; await writeProjectText(this.root, [], 'relocations.json', JSON.stringify(journal)); this.moves.clear(); }
            const document = await this.policies.read(project);
            if (document.relocationRevision !== journal.revision) {
                const references = new Map<string, readonly string[]>(Object.entries(journal.references));
                for (const [old, targets] of references) {
                    const [oldId, oldMethod] = old.split('#');
                    for (const target of targets) {
                        const [id, method] = target.split('#');
                        const floors = document.minimumRisk?.[oldId];
                        if (floors) {
                            document.minimumRisk ||= {};
                            if (oldMethod && method) {
                                for (const [key, level] of Object.entries(floors)) if (key.startsWith(`${oldMethod}--`)) { const next = `${method}--${key.slice(oldMethod.length + 2)}`; document.minimumRisk[id] ||= {}; if (!(next in document.minimumRisk[id])) document.minimumRisk[id][next] = level; delete floors[key]; }
                            } else if (!oldMethod && !method) { document.minimumRisk[id] = { ...floors, ...document.minimumRisk[id] }; delete document.minimumRisk[oldId]; }
                        }
                        const policy = document.tools[oldId]; if (!policy) continue;
                        if (oldMethod && method) {
                            for (const [key, decision] of Object.entries(policy)) if (key.startsWith(`${oldMethod}--`)) { const next = `${method}--${key.slice(oldMethod.length + 2)}`; document.tools[id] ||= {}; if (!(next in document.tools[id])) document.tools[id][next] = decision; delete policy[key]; }
                        } else if (!oldMethod && !method) { document.tools[id] = { ...policy, ...document.tools[id] }; delete document.tools[oldId]; }
                    }
                    if (document.tools[oldId] && !Object.keys(document.tools[oldId]).length) delete document.tools[oldId];
                    if (document.minimumRisk?.[oldId] && !Object.keys(document.minimumRisk[oldId]).length) delete document.minimumRisk[oldId];
                }
                await this.rewriteReferences(project, references); document.relocationRevision = journal.revision; await this.policies.write(document);
            }
            await this.importProject(project);
        });
    }
    private async view(project: string, id: string): Promise<SavedTool> {
        const saved = await this.catalog.get(this.root, id); const document = await this.policies.read(project);
        const defaultMinimumRisk = saved.tool.minimumRisk || {}; const riskOverrides = { ...document.minimumRisk?.[id] };
        const defaults = saved.tool.policy; const overrides = { ...document.tools[id] };
        const access = this.implementations.get(saved.tool.implementation.executor).access(saved.tool.implementation.configuration);
        for (const key of access.retiredCategories || []) { delete overrides[key]; delete riskOverrides[key]; }
        const policyReviewRequired = Object.keys(overrides).some(key => !Object.prototype.hasOwnProperty.call(defaults, key)) || Object.keys(riskOverrides).some(key => !access.categories.some(category => category.id === key));
        const minimumRisk = { ...defaultMinimumRisk, ...riskOverrides };
        const tool = { ...saved.tool, ...(Object.keys(minimumRisk).length ? { minimumRisk } : {}), policy: policyReviewRequired ? Object.fromEntries(Object.keys(defaults).map(key => [key, 'deny' as const])) : { ...defaults, ...overrides } };
        const revision = toolDigest(JSON.stringify({ definition: saved.revision, overrides, riskOverrides }));
        const result: SavedTool = { ...saved, tool, revision, origin: this.builtin(id) ? 'builtin' : 'ide', defaultPolicy: { ...defaults }, defaultMinimumRisk, riskOverrides, policyOverrides: overrides, policyReviewRequired, definitionRevision: saved.revision, definitionPath: join(this.root, 'tools', `${id}.json`) };
        if (tool.implementation.executor === 'methods') result.methods = Object.entries(this.implementations.get('methods').registration(result).executor.methods!).map(([method, entry]) => ({ id: method, name: (tool.implementation.configuration.methods as ToolMethodSpec[]).find(item => item.id === method)!.name, description: entry.executor.definition.description.slice(0, 240), workflowSupport: !!entry.executor.workflowSupport }));
        return result;
    }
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
            if (changed || options.policyScope === 'ide' || options.approveInstallation) await this.catalog.save(this.root, definition, saved?.definitionRevision ?? null, { approveInstallation: options.approveInstallation });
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
    private async rewriteReferences(project: string, mapping: ReadonlyMap<string, readonly string[]>): Promise<void> {
        if (!mapping.size) return;
        const moves = new Map(mapping);
        for (const [old, targets] of mapping) if (!old.includes('#') && targets.length === 1 && !targets[0].includes('#')) { const saved = await this.catalog.get(this.root, targets[0]); for (const method of saved.methods || []) moves.set(`${old}#${method.id}`, [`${targets[0]}#${method.id}`]); }
        const rewrite = (ref: string): readonly string[] => moves.get(ref) || [ref];
        let files: string[] = []; try { files = await readdir(await projectDirectory(project, ['workflows'])); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
        for (const name of files.filter(name => /^[a-z0-9][a-z0-9-]*\.json$/.test(name))) {
            const text = await readProjectText(project, ['workflows'], name); if (!text) continue; const document = JSON.parse(text); let changed = false;
            for (const step of document.steps || []) if (Array.isArray(step.tools)) step.tools = [...new Set(step.tools.flatMap((ref: string) => { const next = rewrite(ref); if (next.length !== 1 || ref !== next[0]) changed = true; return next; }))];
            if (changed) { document.revision++; document.updatedAt = Date.now(); if (await readProjectText(project, ['workflows'], name) !== text) throw new SafeToolError('Workflow changed during tool import. Reload and retry.'); await writeProjectText(project, ['workflows'], name, JSON.stringify(document, null, 2) + '\n'); }
        }
        this.registry.relocateToolReferences(project, moves);
    }
    /** One-time import. A copy outside the project is retained before removing the old directory. */
    private async importProject(project: string): Promise<void> {
        let entries; try { const stat = await lstat(join(project, 'tools')); if (!stat.isDirectory() || stat.isSymbolicLink()) throw new SafeToolError('Project tools must be a real directory before importing.'); entries = await readdir(join(project, 'tools'), { withFileTypes: true }); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; throw error; }
        if (entries.some(entry => !entry.isFile() || !/^[a-z0-9._-]+\.json$/i.test(entry.name))) throw new SafeToolError('The old tools directory contains unknown entries. It was preserved; move those entries before importing.');
        const files = await Promise.all(entries.map(async entry => ({ name: entry.name, text: (await readProjectText(project, ['tools'], entry.name, 128000))! })));
        const backup = ['imports', toolDigest(project), randomUUID()]; for (const file of files) await writeProjectText(this.root, backup, file.name, file.text);
        const document = await this.policies.read(project); const mapping = new Map<string, readonly string[]>();
        for (const file of files.filter(file => !file.name.startsWith('.'))) {
            const raw = JSON.parse(file.text) as ProjectTool; if (!validToolId(raw.id) || file.name !== `${raw.id}.json`) throw new SafeToolError('Cannot import a tool whose ID differs from its file name. Original files are preserved.');
            let definition: SavedTool | undefined; const builtin = this.builtin(raw.id);
            if (raw.id.startsWith('builtin.') && raw.implementation?.executor === 'methods') {
                const installed = (await this.catalog.list(this.root)).tools.filter(item => item.origin === 'builtin');
                const targets: string[] = [];
                for (const old of raw.implementation.configuration.methods as ToolMethodSpec[]) {
                    const matches = installed.flatMap(target => ((target.tool.implementation.configuration.methods || []) as ToolMethodSpec[]).filter(next => isDeepStrictEqual(next.implementation, old.implementation)).map(next => ({ target, next })));
                    if (!matches.length) continue;
                    const { target, next } = matches[0]; const ref = `${target.tool.id}#${next.id}`; targets.push(ref);
                    if (ref !== `${raw.id}#${old.id}`) mapping.set(`${raw.id}#${old.id}`, [ref]);
                    for (const [key, decision] of Object.entries(raw.policy)) if (key.startsWith(`${old.id}--`)) {
                        const mapped = `${next.id}--${key.slice(old.id.length + 2)}`;
                        if (mapped in target.tool.policy) { document.tools[target.tool.id] ||= {}; if (!(mapped in document.tools[target.tool.id])) document.tools[target.tool.id][mapped] = decision; }
                    }
                }
                if (!builtin && targets.length) { mapping.set(raw.id, targets); continue; }
            }
            if (builtin) definition = await this.catalog.get(this.root, raw.id);
            else {
                const tool = this.validate(raw); let id = tool.id; let existing: SavedTool | undefined; try { existing = await this.catalog.get(this.root, id); } catch { /* New tool. */ }
                if (existing && !isDeepStrictEqual({ ...existing.tool, policy: {} }, { ...tool, policy: {} })) { id = `${tool.id.slice(0, 80)}-${toolDigest(JSON.stringify({ ...tool, policy: {} })).slice(0, 12)}`; mapping.set(tool.id, [id]); }
                try { definition = await this.catalog.get(this.root, id); } catch { /* Install a shared definition below. */ }
                if (!definition || definition.tool.id !== id) {
                    const categories = this.implementations.get(tool.implementation.executor).access(tool.implementation.configuration).categories;
                    definition = await this.catalog.save(this.root, { ...tool, id, toolName: id === tool.id ? tool.toolName : projectFunctionName(id), policy: Object.fromEntries(categories.map(category => [category.id, category.defaultDecision])) }, null);
                }
            }
            await this.implementations.get(raw.implementation.executor).importInstallationConsent?.(raw, definition.tool, { projectPath: project, signal: AbortSignal.timeout(30000) });
            const overrides = Object.fromEntries(Object.entries(raw.policy).filter(([key, decision]) => Object.prototype.hasOwnProperty.call(definition!.tool.policy, key)));
            if (Object.keys(overrides).length) document.tools[definition.tool.id] = { ...overrides, ...document.tools[definition.tool.id] };
            if (raw.minimumRisk) { document.minimumRisk ||= {}; document.minimumRisk[definition.tool.id] = { ...raw.minimumRisk, ...document.minimumRisk[definition.tool.id] }; }
        }
        await this.policies.write(document); await this.rewriteReferences(project, mapping);
        for (const file of files) if (await readProjectText(project, ['tools'], file.name, 128000) !== file.text) throw new SafeToolError('Project tools changed during import. Reload before retrying.');
        for (const file of files) await unlink(join(project, 'tools', file.name)); await rmdir(join(project, 'tools'));
    }
}

import { ProjectTool } from '../../../common/project-tool-service';
import { AccessCategory } from '../../../common/tool-policy';
import { ToolRegistry } from './contracts';
export interface ToolFamily { id: string; name: string; description: string; methods: { id: string; source: string; name: string }[]; }
export function familyReferences(text: string, families:ToolFamily[]=[]): string {
    const names=Object.fromEntries(families.flatMap(family=>family.methods.map(method=>[method.source,`${family.id}.${method.id}`])));
    if(!Object.keys(names).length)return text;
    return text.replace(new RegExp(`\\b(${Object.keys(names).sort((a,b)=>b.length-a.length).join('|')})\\b`,'g'), name=>names[name]);
}
export interface BuiltinTemplate { tool: ProjectTool; module: string; version: string; categories: AccessCategory[]; workflowSupport?: boolean; }
export function builtinTemplates(registry: ToolRegistry): BuiltinTemplate[] {
    const catalog = registry.catalog(); const grouped = new Set(registry.families.flatMap(family => family.methods.map(method => method.source)));
    const result: BuiltinTemplate[] = registry.families.map(family => {
        const categories: AccessCategory[] = [];
        const methods = family.methods.map(method => { const source = catalog.find(item => item.executor.definition.name === method.source); if (!source) throw new Error(`Missing installed method handler ${method.source}.`);
            categories.push(...source.access.categories.map(category => ({ ...category, id: `${method.id}--${category.id}`, label: `${method.name} · ${category.label}` })));
            return { id: method.id, name: method.name, description: familyReferences(source.executor.definition.description,registry.families), implementation: { executor: 'handler', configuration: { handler: `${source.module}/${method.source}`, version: source.version.split('.')[0], settings: {} } } };
        });
        const command = catalog.find(item => item.executor.definition.name === family.id);
        return { module: command?.module || 'builtin.methods', version: '1.0.0', categories, tool: { schemaVersion: 2, id: `builtin.${family.id}`, toolName: family.id, name: family.name, description: family.description, implementation: { executor: 'methods', configuration: { methods } }, ...(categories.some(category => category.defaultMinimumRisk) ? { minimumRisk: Object.fromEntries(categories.filter(category => category.defaultMinimumRisk).map(category => [category.id, category.defaultMinimumRisk!])) } : {}), policy: Object.fromEntries(categories.map(category => [category.id, category.defaultDecision])) } };
    });
    for (const item of catalog.filter(item => !grouped.has(item.executor.definition.name))) result.push({ module: item.module, version: item.version, categories: item.access.categories, workflowSupport: item.executor.workflowSupport, tool: { schemaVersion: 2, id: `builtin.${item.executor.definition.name}`, toolName: item.executor.definition.name, name: item.executor.definition.name.replace(/_/g,' ').replace(/^./,c=>c.toUpperCase()), description: item.executor.definition.description, implementation: { executor: 'handler', configuration: { handler: `${item.module}/${item.executor.definition.name}`, version: item.version.split('.')[0], settings: {} } }, ...(item.access.categories.some(category => category.defaultMinimumRisk) ? { minimumRisk: Object.fromEntries(item.access.categories.filter(category => category.defaultMinimumRisk).map(category => [category.id, category.defaultMinimumRisk!])) } : {}), policy: Object.fromEntries(item.access.categories.map(category => [category.id, category.defaultDecision])) } });
    return result;
}

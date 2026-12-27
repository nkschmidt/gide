import { createHash } from 'crypto';
import { AccessDecision } from '../../../common/tool-policy';
import { readProjectText, writeProjectText } from './project-files';
import { SafeToolError } from '../modules/file-tools';
export interface ProjectToolPolicies { schemaVersion: 1; project: string; tools: Record<string, Record<string, AccessDecision>>; }
/** Only explicit differences live here. Missing values inherit the current IDE defaults. */
export class ProjectToolPolicyRepository {
    constructor(private readonly root: string) { }
    private key(project: string): string { return createHash('sha256').update(project).digest('hex') + '.json'; }
    async read(project: string): Promise<ProjectToolPolicies> {
        const text = await readProjectText(this.root, ['project-policies'], this.key(project));
        if (!text) return { schemaVersion: 1, project, tools: {} };
        let document: ProjectToolPolicies; try { document = JSON.parse(text); } catch { throw new SafeToolError('Project tool policies are not valid JSON.'); }
        if (Object.keys(document).sort().join(',') !== 'project,schemaVersion,tools' || document.schemaVersion !== 1 || document.project !== project || !document.tools || Array.isArray(document.tools) || typeof document.tools !== 'object' || Object.values(document.tools).some(policy => !policy || typeof policy !== 'object' || Array.isArray(policy) || Object.values(policy).some(value => !['allow', 'ask', 'deny'].includes(value)))) throw new SafeToolError('Project tool policies are invalid. Restore the project policy settings.');
        return document;
    }
    write(document: ProjectToolPolicies): Promise<void> { return writeProjectText(this.root, ['project-policies'], this.key(document.project), JSON.stringify(document, null, 2) + '\n'); }
}

import { RiskFloors, validRiskFloors } from '../../../common/tool-risk';
import { createHash } from 'crypto';
import { AccessDecision } from '../../../common/tool-policy';
import { readProjectText, writeProjectText } from './project-files';
import { SafeToolError } from '../modules/file-tools';
export interface ProjectToolPolicies { schemaVersion: 1; project: string; relocationRevision?: number; tools: Record<string, Record<string, AccessDecision>>; minimumRisk?: Record<string, RiskFloors>; }
/** Only explicit differences live here. Missing values inherit the current IDE defaults. */
export class ProjectToolPolicyRepository {
    constructor(private readonly root: string) { }
    private key(project: string): string { return createHash('sha256').update(project).digest('hex') + '.json'; }
    async read(project: string): Promise<ProjectToolPolicies> {
        const text = await readProjectText(this.root, ['project-policies'], this.key(project));
        if (!text) return { schemaVersion: 1, project, tools: {} };
        let document: ProjectToolPolicies; try { document = JSON.parse(text); } catch { throw new SafeToolError('Project tool policies are not valid JSON.'); }
        if (document.schemaVersion !== 1 || document.project !== project || !document.tools || Array.isArray(document.tools) || typeof document.tools !== 'object' || Object.values(document.tools).some(policy => !policy || typeof policy !== 'object' || Array.isArray(policy) || Object.values(policy).some(value => !['allow', 'ask', 'deny'].includes(value)))) throw new SafeToolError('Project tool policies are invalid. Restore the project policy settings.');
        if (document.minimumRisk !== undefined && (!document.minimumRisk || typeof document.minimumRisk !== 'object' || Array.isArray(document.minimumRisk) || Object.values(document.minimumRisk).some(value => !validRiskFloors(value)))) throw new SafeToolError('Project minimum risk policies are invalid.');
        return document;
    }
    write(document: ProjectToolPolicies): Promise<void> { return writeProjectText(this.root, ['project-policies'], this.key(document.project), JSON.stringify(document, null, 2) + '\n'); }
}

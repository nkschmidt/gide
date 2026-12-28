import { access, realpath } from 'fs/promises';
import { join } from 'path';
import { ProjectDocument, ProjectDocumentService } from '../common/project-document-service';
export interface ProjectDocumentProvider { readonly id: string; supports(path: string): boolean; read(project: string, path: string): Promise<ProjectDocument>; }
export class ProjectDocuments implements ProjectDocumentService {
    constructor(private readonly providers: readonly ProjectDocumentProvider[]) {
        if (new Set(providers.map(provider => provider.id)).size !== providers.length) throw new Error('Duplicate document presentation provider.');
    }
    private provider(path: string): ProjectDocumentProvider | undefined {
        if (typeof path !== 'string' || path.length > 512 || /[\\:\0-\x1f]/.test(path) || path.split('/').some(part => !part || part === '.' || part === '..')) return undefined;
        const matches = this.providers.filter(provider => provider.supports(path));
        if (matches.length > 1) throw new Error('Ambiguous document presentation.');
        return matches[0];
    }
    private async project(path: string) { const root = await realpath(path); await access(join(root, 'project.theia-workspace')); return root; }
    async canOpen(project: string, path: string): Promise<boolean> { if (!this.provider(path)) return false; await this.project(project); return true; }
    async read(project: string, path: string): Promise<ProjectDocument> {
        const provider = this.provider(path); if (!provider) throw new Error('No presentation is registered for this project document.');
        const document = await provider.read(await this.project(project), path);
        if (document.path !== path) throw new Error('Document presentation returned another path.');
        return document;
    }
}

import { ConversationBlock } from './conversation-content';
export const ProjectDocumentService = Symbol('ProjectDocumentService');
export const ProjectDocumentServicePath = '/services/project-documents';
export interface ProjectDocument { path: string; title: string; description?: string; revision: string; blocks: ConversationBlock[]; }
/** Read-only presentations of registered project artifacts, independent of editors and model tools. */
export interface ProjectDocumentService {
    canOpen(project: string, path: string): Promise<boolean>;
    read(project: string, path: string): Promise<ProjectDocument>;
}

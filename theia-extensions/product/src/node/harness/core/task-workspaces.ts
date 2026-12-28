import { ToolContext } from './contracts';
/** A repository connection is an authority; a workspace is its task-local source view. */
export interface WorkspaceRepository { id: string; root: string; connectionId?: string; }
export interface RepositoryWorkspace { root: string; sourceRoot: string; isolated: boolean; identity: string; }
export interface TaskWorkspaces {
    readonly instructions: string;
    directory(context: ToolContext): Promise<string>;
    resolve(repository: WorkspaceRepository, context: ToolContext): Promise<RepositoryWorkspace>;
}

import { readFile, realpath } from 'fs/promises';
import { resolve } from 'path';
import { ToolContext } from '../core/contracts';
import { WorkspaceRepository, RepositoryWorkspace } from '../core/task-workspaces';
import { SafeToolError } from '../core/tool-errors';
export interface RepositoryRegistration { connectionId?: string; id: string; path: string; source?: string; }
export async function registeredRepositories(context: ToolContext): Promise<RepositoryRegistration[]> {
    context.signal.throwIfAborted();
    const workspace = JSON.parse(await readFile(resolve(context.projectPath, 'project.theia-workspace'), 'utf8'));
    return (Array.isArray(workspace.governedRepositories) ? workspace.governedRepositories : []).filter((item: RepositoryRegistration) => item && /^[a-z0-9][a-z0-9-]*$/i.test(item.id) && typeof item.path === 'string');
}
export async function registeredRepository(repository: unknown, context: ToolContext): Promise<WorkspaceRepository> {
    if (context.purpose === 'repository-analysis' && context.repository !== repository) throw new SafeToolError('Research may inspect only its own connected repository.');
    if (typeof repository !== 'string') throw new SafeToolError('Choose a connected repository by its ID.');
    const entry = (await registeredRepositories(context)).find(item => item.id === repository);
    if (!entry) throw new SafeToolError('Repository is not connected. Use repositories_list to get available IDs.');
    const root = await realpath(resolve(context.projectPath, entry.path));
    if (await realpath(resolve(context.projectPath, 'repositories', entry.id)) !== root) throw new SafeToolError('The repository link does not match its registration. Reconnect this repository.');
    return { id: entry.id, root, connectionId: entry.connectionId };
}
export async function repositoryWorkspace(repository: unknown, context: ToolContext): Promise<RepositoryWorkspace & { id: string; connectionId?: string }> {
    const connection = await registeredRepository(repository, context);
    const workspace = context.workspaces ? await context.workspaces.resolve(connection, context) : { root: connection.root, sourceRoot: connection.root, isolated: false, identity: connection.connectionId || connection.root };
    return { ...workspace, id: connection.id, connectionId: connection.connectionId };
}

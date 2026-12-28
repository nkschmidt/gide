import { pathToFileURL } from 'url';
import { ToolContext } from '../harness/core/contracts';
import { registeredRepositories, repositoryWorkspace } from '../harness/modules/repository-registration';
import { McpWorkspaceScope } from './client';
/** MCP roots are an advisory protocol capability, never an OS filesystem boundary. */
export function mcpWorkspace(context: ToolContext): McpWorkspaceScope | undefined {
    if (!context.workspaces || !context.taskId) return undefined;
    const roots = async () => Promise.all((await registeredRepositories(context)).map(async entry => {
        const workspace = await repositoryWorkspace(entry.id, context);
        return { name: entry.id, uri: pathToFileURL(workspace.root).href };
    }));
    return {
        id: context.taskId,
        roots,
        directory: async () => { await roots(); return context.workspaces!.directory(context); }
    };
}

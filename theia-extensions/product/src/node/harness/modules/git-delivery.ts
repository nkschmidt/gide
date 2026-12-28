import { gitDirectories } from './git-tools';
import { RepositoryWorkflowState } from './repository-workflow-state';
import { ToolResultSemantics } from '../core/tool-results';
import { readFile, lstat } from 'fs/promises';
import { resolve } from 'path';
import { ToolContext, ToolRegistry } from '../core/contracts';
import { scopeAccess } from '../core/tool-access';
import { WorkflowOperationAccess } from '../core/workflow-features';
import { SafeToolError } from './file-tools';
import { git, gitRoot, gitState, repositoryMutation } from './git-tools';
import { GitHubPullRequests, parseGitRemote, publicationPage, pushTaskBranch } from './git-forge';
import { PullRequestClient } from './forge-client';

const deliveryResult:ToolResultSemantics={handoff:action=>{
    const result=JSON.parse(action.result||'{}');
    return {repository:action.args.repository,operation:action.handlerTool||action.tool,...Object.fromEntries(['status','commit','url','formUrl','linkKind'].filter(key=>typeof result[key]==='string').map(key=>[key,result[key].slice(0,2000)])), headVerified: result.headVerified, diagnostics: result.diagnostics};
}};
const text = { type: 'string' };
function input(value: unknown, max: number, multiline = false): string {
    if (typeof value !== 'string' || !value.trim() || value.length > max || /\0/.test(value) || (!multiline && /[\r\n]/.test(value))) {
        throw new SafeToolError('Provide a valid title or description within the tool limits.');
    }
    return value.trim();
}

export function registerGitDelivery(registry: ToolRegistry, workflow: WorkflowOperationAccess, clients: readonly PullRequestClient[] = [new GitHubPullRequests()]): void {
    const repositories = new RepositoryWorkflowState(workflow.store);
    const inspect = async (args: Record<string, unknown>, context: ToolContext) => {
        const root = await gitRoot(args.repository, context);
        const state = await gitState(root, context);
        const directories = await gitDirectories(args.repository, context);
        const base = repositories.branch(context, String(args.repository))?.base || state.defaultBranch;
        if (!state.branch || state.branch === 'HEAD' || !base || state.branch === base) throw new SafeToolError('Check out a feature branch and identify its base before publishing.');
        for (const entry of ['MERGE_HEAD', 'rebase-merge', 'rebase-apply', 'CHERRY_PICK_HEAD', 'REVERT_HEAD']) {
            const exists = await lstat(resolve(directories.directory, entry)).then(() => true, error => {
                if (error.code === 'ENOENT') return false;
                throw error;
            });
            if (exists) throw new SafeToolError('Finish the in-progress Git operation before publishing.');
        }
        return { root, head: state.head, branch: state.branch, base, fingerprint: state.fingerprint };
    };
    const available = (context: ToolContext) => context.purpose !== 'repository-analysis';

    const preparePullRequest = async (args: Record<string, unknown>, context: ToolContext, githubOnly: boolean) => {
        const title = input(args.title, 160);
        const description = input(args.description, 6000, true);
        const target = await inspect(args, context);
        const config = await readFile(resolve((await gitDirectories(args.repository, context)).common, 'config'), 'utf8');
        if (/^\s*\[\s*(?:url|http|credential)(?:\s|\]|\.)/im.test(config)) throw new SafeToolError('Repository transport overrides are outside the pull request tool boundary.');
        const remotes = (await git(target.root, ['remote', 'get-url', '--push', '--all', 'origin'], context)).trim().split(/\r?\n/);
        if (remotes.length !== 1) throw new SafeToolError('Configure one push URL for origin before publishing.');
        const configuredProvider = (await git(target.root, ['config', '--local', '--get', 'governed.forge'], context).catch(() => '')).trim();
        const remote = parseGitRemote(remotes[0], configuredProvider);
        if (githubOnly && remote.provider !== 'github') throw new SafeToolError('This remote is not a recognized GitHub repository. Use Git pull request instead.');
        return { scope: 'remote-pull-request', target, remote, title, description, review: {
            kind: 'pull-request', destination: remote.web, branch: target.branch, base: target.base,
            commit: target.head, title, description
        } };
    };
    for (const githubOnly of [false, true]) registry.register({ results:deliveryResult,
        workflowOperations: ['repository-publish'],
        requiresApproval: true,
        access: scopeAccess({ 'remote-pull-request': 'ask' }, undefined, ['write', 'network', 'publish']),
        available,
        definition: {
            name: githubOnly ? 'github_pull_request' : 'git_pull_request',
            description: githubOnly
                ? 'Propose pushing the exact task commit to a GitHub origin and creating a PR through the signed-in GitHub CLI. Returns a verified existing PR URL or creates a PR. Push success and PR confirmation are separate; an unconfirmed PR includes diagnostics and a formUrl, never a claimed PR link. Requires user confirmation.'
                : 'Propose pushing the exact task commit to origin and opening a pull request. GitLab can create a merge request during push. GitHub can use the signed-in GitHub CLI. Bitbucket opens the browser form. Requires user confirmation. On denial leave the commit local.',
            parameters: { type: 'object', properties: { repository: text, title: text, description: text }, required: ['repository', 'title', 'description'], additionalProperties: false }
        },
        prepare: (args, context) => preparePullRequest(args, context, githubOnly),
        execute: async (args, prepared, context) => repositoryMutation(args.repository, context, async () => {
            const actual = await preparePullRequest(args, context, githubOnly);
            if (JSON.stringify(actual) !== JSON.stringify(prepared)) throw new SafeToolError('The reviewed branch or destination changed. Request approval again.');
            const { remote, target, title, description } = actual;
            const mergeRequest = await pushTaskBranch(remote, target, title, description, context);
            if (mergeRequest) return JSON.stringify({ status: 'created', url: mergeRequest, commit: target.head });
            const client = clients.find(item => item.provider === remote.provider);
            if (client) {
                // Provider adapters return explicit partial outcomes; unexpected failures remain visible.
                const result = await client.ensure(remote, target, title, description, context);
                context.signal.throwIfAborted();
                if (result.status !== 'unconfirmed') return JSON.stringify({ ...result, commit: target.head, linkKind: 'pull-request' });
                return JSON.stringify({ status: 'published', commit: target.head, linkKind: 'form', formUrl: publicationPage(remote, target), diagnostics: result.diagnostics });
            }
            const page = publicationPage(remote, target);
            return JSON.stringify({ status: 'published', commit: target.head, ...(remote.provider === 'other' ? { linkKind: 'repository', url: page } : { linkKind: 'form', formUrl: page }) });
        })
    });
}

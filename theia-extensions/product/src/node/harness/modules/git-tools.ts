import { realpath } from 'fs/promises';
import { relative } from 'path';
import { gitLayout, validateGitMetadata } from './git-layout';
import { RepositoryWorkflowState } from './repository-workflow-state';
import { DevelopmentWorkflowAccess } from './development-workflow-feature';
import { repositoryComparison } from './repository-comparison';
import { hostGitAuthentication } from './git-authentication';
import { jsonProgress } from '../core/tool-progress';
import { currentEnvironment } from '../../environments/execution-environment';
import { registerGitDelivery } from './git-delivery';
import { resourceAccess, scopeAccess } from '../core/tool-access';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { ToolContext, ToolRegistry } from '../core/contracts';
import { WorkflowOperationAccess } from '../core/workflow-features';
import { resourceLocks } from '../storage/mutation-queue';
import { SafeToolError } from './file-tools';
import { resolveRepositoryTarget } from './repository-tools';
import { hashText, repositoryFilePath } from './changesets';
const exec = promisify(execFile);
const environment = () => ({ ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))), GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null', GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C' });
export async function gitDirectories(repository: unknown, context: ToolContext) {
    const { root, sourceRoot } = await resolveRepositoryTarget({ repository, path: '.', offset: 0 }, context);
    return { root, ...await gitLayout(root, sourceRoot) };
}
export async function gitRoot(repository: unknown, context: ToolContext): Promise<string> {
    const { root, sourceRoot } = await resolveRepositoryTarget({ repository, path: '.', offset: 0 }, context);
    const layout = await gitLayout(root, sourceRoot);
    await validateGitMetadata(layout.common, context.signal);
    if (relative(await realpath((await git(root, ['rev-parse', '--show-toplevel'], context)).trim()), root) !== '') throw new SafeToolError('The selected folder must be the Git repository root.');
    return root;
}

export async function git(root: string, args: string[], context: ToolContext, options?: { environment: NodeJS.ProcessEnv; timeout: number; includeStderr?: boolean; authentication?: boolean }): Promise<string> {
    context.signal.throwIfAborted();
    const connection = options?.authentication ? await hostGitAuthentication.resolve(root, context.signal) : undefined;
    const variables = Object.fromEntries(Object.entries(currentEnvironment()?.variables || {}).filter(([key]) => !/^(GIT_|SSH_|GCM_)/i.test(key)));
    const processEnvironment = connection ? { ...connection.environment(), ...options?.environment } : { ...environment(), ...variables, ...options?.environment };
    try { const result = await exec('git', ['--literal-pathspecs', '--no-pager', '-C', root, '-c', 'core.fsmonitor=false', '-c', 'core.untrackedCache=false', '-c', 'core.hooksPath=/dev/null', '-c', 'core.pager=cat', '-c', 'diff.external=', ...args], { cwd: root, env: processEnvironment, timeout: options?.timeout ?? 10000, maxBuffer: 512000, signal: context.signal }); const output = options?.includeStderr ? result.stdout + '\n' + result.stderr : result.stdout; return connection ? connection.redact(output) : output; }
    catch { context.signal.throwIfAborted(); throw new SafeToolError('The bounded Git operation failed. Inspect repository state; no arbitrary Git command is accepted.'); }
}
export interface GitState { branch: string; head: string; defaultBranch: string; clean: boolean; entries: { status: string; path: string; previousPath?: string }[]; fingerprint: string; remoteFreshness: string; }
/** Semantic effects determine lock mode; command names do not. */
export async function repositoryAccess<T>(repository: unknown, context: ToolContext, operation: import('../../../common/tool-policy').OperationAnalysis, action: () => Promise<T>): Promise<T> {
    return repositoriesAccess([repository], context, operation, action);
}
/** Acquire a complete resource set once; nested project leases would deadlock. */
export async function repositoriesAccess<T>(repositories: readonly unknown[], context: ToolContext, operation: import('../../../common/tool-policy').OperationAnalysis, action: () => Promise<T>): Promise<T> {
    const roots = await Promise.all(repositories.map(repository => gitRoot(repository, context)));
    const mode = operation.effects.length && operation.effects.every(effect => effect === 'read') ? 'read' as const : 'write' as const;
    return resourceLocks.run([{ key: context.projectPath, mode: 'read' }, ...roots.map(root => ({ key: `repository:${root}`, mode }))], context.signal, action);
}
export async function repositoryMutation<T>(repository: unknown, context: ToolContext, action: () => Promise<T>): Promise<T> {
    return repositoryAccess(repository, context, { category: 'mutation', effects: ['write'] }, action);
}
export async function gitState(root: string, context: ToolContext): Promise<GitState> {
    const head = (await git(root, ['rev-parse', '--verify', 'HEAD'], context)).trim();
    let branch = ''; try { branch = (await git(root, ['symbolic-ref', '--short', 'HEAD'], context)).trim(); } catch { /* Detached HEAD is reported, never switched implicitly. */ }
    let defaultBranch = ''; try { defaultBranch = (await git(root, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], context)).trim().replace(/^origin\//, ''); } catch { /* Fall back to an existing main/master ref. */ }
    if (!defaultBranch) for (const candidate of ['main', 'master']) { try { await git(root, ['show-ref', '--verify', `refs/heads/${candidate}`], context); defaultBranch = candidate; break; } catch { /* Try next base. */ } }
    const raw = await git(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all'], context); const parts = raw.split('\0').filter(Boolean); const entries: GitState['entries'] = [];
    for (let index = 0; index < parts.length; index++) { const value = parts[index]; const status = value.slice(0, 2); const path = repositoryFilePath(value.slice(3)); const previousPath = /[RC]/.test(status) ? repositoryFilePath(parts[++index]) : undefined; entries.push({ status, path, ...(previousPath ? { previousPath } : {}) }); }
    return { branch, head, defaultBranch, clean: !raw, entries, fingerprint: hashText(JSON.stringify({ branch, head, raw })), remoteFreshness: 'Local references only; no network fetch or remote freshness claim.' };
}
export function registerGitTools(tools: ToolRegistry, workflow: WorkflowOperationAccess): void {
    registerGitDelivery(tools, workflow); const access = new DevelopmentWorkflowAccess(workflow); const repositories = new RepositoryWorkflowState(workflow.store);
    tools.register({ concurrency: 'parallel-read', progress: jsonProgress, access: scopeAccess({ 'registered-git-read': 'allow' }, undefined, ['read']), definition: { name: 'git_status', description: 'Inspect branch, HEAD, default main/master branch and structured working-tree changes inside one registered repository. No shell, fetch, checkout or commit. Remote freshness is not verified.', parameters: { type: 'object', properties: { repository: { type: 'string' } }, required: ['repository'], additionalProperties: false } }, prepare: async (args, context) => ({ scope: 'registered-git-read', root: await gitRoot(args.repository, context) }), execute: async (args, prepared, context) => { const root = await gitRoot(args.repository, context); if (root !== prepared.root) throw new SafeToolError('Repository registration changed.'); return JSON.stringify({ repository: args.repository, ...await gitState(root, context) }); } });
    tools.register({ concurrency: 'parallel-read', progress: jsonProgress, access: scopeAccess({ 'registered-git-read': 'allow' }, undefined, ['read']), definition: { name: 'git_diff', description: 'Read structured changed-file entries against the recorded task base commit when present, otherwise HEAD, in a registered repository. No external diff/textconv, arbitrary refs or options. Pass a repository-relative file path or empty string for all tracked changes. Default view summary includes statistics. Request view patch for bounded patch content when inspecting code. Untracked file names appear in git_status; read their content with files_read.', parameters: { type: 'object', properties: { repository: { type: 'string' }, path: { type: 'string' }, view: { type: 'string', enum: ['summary', 'patch'] } }, required: ['repository', 'path'], additionalProperties: false } }, prepare: async (args, context) => { if (args.view !== undefined && !['summary', 'patch'].includes(String(args.view))) throw new SafeToolError('Choose summary or patch view.'); if (args.path !== '') repositoryFilePath(args.path); return { scope: 'registered-git-read', root: await gitRoot(args.repository, context) }; }, execute: async (args, prepared, context) => {
        const root = await gitRoot(args.repository, context); if (root !== prepared.root) throw new SafeToolError('Repository registration changed.');
        const comparison = context.taskId ? repositoryComparison(workflow.store.task(context.taskId), String(args.repository)) : undefined;
        const base = comparison?.baseline || 'HEAD'; const range = [base, ...(comparison?.target ? [comparison.target] : [])];
        const paths = args.path === '' ? [] : [repositoryFilePath(args.path)]; const flags = ['diff', '--no-ext-diff', '--no-textconv', '--no-renames'];
        const raw = await git(root, [...flags, '--name-status', '-z', ...range, '--', ...paths], context); const entries = raw.split('\0').filter(Boolean); const files = [];
        for (let i = 0; i < entries.length; i += 2) files.push({ status: entries[i], path: repositoryFilePath(entries[i + 1]) });
        const view = args.view || 'summary';
        if (!['summary', 'patch'].includes(String(view))) throw new SafeToolError('Choose summary or patch view.');
        const output = await git(root, [...flags, view === 'patch' ? '--unified=3' : '--stat', ...range, '--', ...paths], context);
        return JSON.stringify({ repository: args.repository, baseCommit: base, targetCommit: comparison?.target, view, files: files.slice(0, 200), ...(view === 'patch' ? { patch: output.slice(0, 60000) } : { statistics: output.slice(0, 8000), next: 'Use view patch with a specific path for source inspection.' }), limited: output.length > (view === 'patch' ? 60000 : 8000) || files.length > 200 });
    } });
    tools.register({ workflowOperations: ['branch-create'], access: resourceAccess(scopeAccess({ 'workflow-branch': 'allow' }, undefined, ['write']), args => [{type:'repository-source',id:String(args.repository),change:'update'}]), definition: { name: 'git_branch_create', description: 'Create and switch HEAD to a new feature branch at the current clean agreed base, or revalidate the recorded task branch on a repeat pass. Revalidation checks the actual branch and reviewed Git snapshot, preserves existing work and never creates another branch. Requires a ready branch-create workflow step and an approved ChangeSet containing this repository. Never resets, stashes, commits, switches an existing base or overwrites a branch. expectedHead and expectedState come from git_status. For initial detached creation, baseRef may explicitly identify the agreed local or configured remote-tracking branch; it must resolve to current HEAD. Omit baseRef on continuation.', parameters: { type: 'object', properties: { repository: { type: 'string' }, baseBranch: { type: 'string' }, baseRef: { type: 'string', description: 'Optional initial source ref: refs/heads/<baseBranch> or refs/remotes/<configured-remote>/<baseBranch>. This selects no remote operation; the model verifies freshness.' }, branch: { type: 'string' }, expectedHead: { type: 'string' }, expectedState: { type: 'string' } }, required: ['repository', 'baseBranch', 'branch', 'expectedHead', 'expectedState'], additionalProperties: false } }, available: context => context.purpose !== 'repository-analysis', prepare: async (args, context) => {
        await access.authorize(context, 'branch-create', String(args.repository));
        if (typeof args.branch !== 'string' || !/^[a-z0-9][a-z0-9._/-]{0,99}$/i.test(args.branch) || args.branch.includes('..') || args.branch.endsWith('/') || args.branch.includes('//') || args.branch.endsWith('.lock') || args.branch === args.baseBranch) throw new SafeToolError('Choose a new feature branch name.');
        if(args.baseRef!==undefined&&(typeof args.baseRef!=='string'||!args.baseRef.startsWith('refs/')||args.baseRef.length>300))throw new SafeToolError('Use an explicit local or configured remote-tracking base ref.');
        return { scope: 'workflow-branch', root: await gitRoot(args.repository, context), base: args.baseBranch, baseRef: args.baseRef, branch: args.branch, head: args.expectedHead, state: args.expectedState };
    }, execute: async (args, prepared, context) => repositoryMutation(args.repository, context, async () => {
        const scopes = await access.authorize(context, 'branch-create', String(args.repository)); const root = await gitRoot(args.repository, context); if (root !== prepared.root || args.baseBranch !== prepared.base || args.baseRef !== prepared.baseRef || args.branch !== prepared.branch || args.expectedHead !== prepared.head || args.expectedState !== prepared.state) throw new SafeToolError('Prepared branch parameters changed.');
        const state = await gitState(root, context);
        const recorded = repositories.branch(context, String(args.repository));
        if (recorded) {
            if (args.branch !== recorded.branch || args.baseBranch !== recorded.base || state.branch !== recorded.branch || state.head !== args.expectedHead || state.fingerprint !== args.expectedState || !scopes.some(scope => (scope.baseBranch || state.defaultBranch) === recorded.base)) throw new SafeToolError('The recorded task branch changed. Reconcile its actual state with the user; no branch was recreated or reset.');
            return JSON.stringify({ repository: args.repository, workBranch: recorded.branch, baseBranch: recorded.base, baseCommit: recorded.head, reused: true });
        }
        const target = await resolveRepositoryTarget({ repository: args.repository, path: '.', offset: 0 }, context);
        let detachedBase=false;
        if(args.baseRef!==undefined||target.isolated&&!state.branch){
            // Validate the model-selected ref; fetching and choosing a base remain workflow decisions.
            const baseRef=typeof args.baseRef==='string'?args.baseRef:`refs/heads/${args.baseBranch}`;
            const remotes=(await git(root,['remote'],context)).trim().split(/\r?\n/).filter(Boolean);
            if(![`refs/heads/${args.baseBranch}`,...remotes.map(remote=>`refs/remotes/${remote}/${args.baseBranch}`)].includes(baseRef))throw new SafeToolError('The source ref must identify the approved base branch locally or on a configured remote.');
            await git(root,['check-ref-format',baseRef],context);
            const matches=(await git(root,['rev-parse','--verify',`${baseRef}^{commit}`],context)).trim()===state.head;
            if(args.baseRef!==undefined&&!matches)throw new SafeToolError('The selected base ref does not match the reviewed task HEAD. Recheck source state.');
            detachedBase=target.isolated&&!state.branch&&matches;
        }
        if (!state.clean || state.head !== args.expectedHead || state.fingerprint !== args.expectedState || (state.branch !== args.baseBranch && !detachedBase) || !scopes.some(scope => (scope.baseBranch || state.defaultBranch) === args.baseBranch)) throw new SafeToolError('Repository must be clean, unchanged and on its detected default or explicitly approved base branch. Resolve unexpected state with the user; do not reset or stash.');
        await git(root, ['check-ref-format', '--branch', String(args.branch)], context);
        await git(root, ['branch', '--no-track', String(args.branch), state.head], context);
        // This changes only HEAD at the same commit: no checkout filters, hooks or work-tree writes.
        await git(root, ['symbolic-ref', 'HEAD', `refs/heads/${args.branch}`], context);
        // The agreed base is an explicit input; a detached source view has no symbolic branch name.
        const result = { branch: String(args.branch), base: String(args.baseBranch), head: state.head }; repositories.record(context, String(args.repository), result);
        return JSON.stringify({ repository: args.repository, workBranch: result.branch, baseBranch: result.base, baseCommit: result.head });
    }) });
}

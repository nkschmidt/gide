import { TaskWorkspaces } from '../core/task-workspaces';
import { comparisonRepositories, repositoryComparison } from './repository-comparison';
import { createHash } from 'crypto';
import { Task } from '../../../common/task-service';
import { WorkflowObserver } from '../core/workflow-engine';
import { git, gitRoot, gitState } from './git-tools';
import { sourceIdentity } from './git-snapshot';
import { SafeToolError } from './file-tools';
import { readFile } from 'fs/promises';
import { resolve } from 'path';

/** Optional evidence adapter. The workflow state machine has no Git-specific transitions. */
export class RepositoryWorkflowObserver implements WorkflowObserver {
    constructor(private readonly workspaces?: TaskWorkspaces) {}
    readonly id = 'repository-source';
    readonly name = 'Repository source state';
    readonly description = 'Show changed files from Git and reject approval or completion if the reviewed source changes.';
    context(task: Task): Record<string, unknown> {
        return {
            role: 'comparison-baselines',
            repositories: comparisonRepositories(task).map(repository => ({ repository, baseCommit: repositoryComparison(task, repository)!.baseline, targetCommit: repositoryComparison(task, repository)!.target, sourceWorkflowRunId: repositoryComparison(task, repository)!.origin })),
            authority: 'baseCommit is the immutable starting commit for comparison, NOT current HEAD or a required commit receipt. Implementation and commits normally move HEAD away from baseCommit. Read Git status/diff for current branch, HEAD and worktree. Never rebind or replace the baseline just because HEAD changed. Baseline differences do not block publishing; the publication tool inspects the actual current commit and destination.'
        };
    }
    async comparisons(task: Task, signal: AbortSignal) {
        const result: import('../../../common/workflow-run').ResourceComparison[] = [];
        for (const repository of comparisonRepositories(task)) {
            const scope = repositoryComparison(task, repository)!; const context = { workspaces: this.workspaces, projectPath: task.projectPath, taskId: task.id, signal };
            const state = await gitState(await gitRoot(repository, context), context);
            result.push({ ...scope, ...(scope.target ? {} : { target: state.clean ? state.head : undefined }), origin: task.workflow!.instanceId });
        }
        return result;
    }
    async capture(task: Task, signal: AbortSignal) {
        const repositories: { repository: string; branch: string; head: string; files: { path: string; status: string }[] }[] = [];
        const identities: unknown[] = [];
        const repositoriesInScope = comparisonRepositories(task);
        const workspace = JSON.parse(await readFile(resolve(task.projectPath, 'project.theia-workspace'), 'utf8'));
        const ids: string[] = repositoriesInScope.length ? repositoriesInScope : (workspace.governedRepositories || []).map((item: { id: string }) => item.id);
        for (const repository of ids.sort()) {
            const context = { workspaces: this.workspaces, projectPath: task.projectPath, taskId: task.id, signal };
            const root = await gitRoot(repository, context); const before = await sourceIdentity(repository, context, { includeRevision: false });
            const state = await gitState(root, context);
            const scope = repositoryComparison(task, repository);
            const raw = (await git(root, ['diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--name-status', '-z', scope?.baseline || state.head, ...(scope?.target ? [scope.target] : []), '--'], context)).split('\0').filter(Boolean);
            const files = new Map<string, string>(); for (let index = 0; index < raw.length; index += 2) files.set(raw[index + 1], raw[index]);
            for (const entry of state.entries) if (!scope?.target && entry.status === '??') files.set(entry.path, 'A');
            if (await sourceIdentity(repository, context, { includeRevision: false }) !== before) throw new SafeToolError('Repository changed while preparing review evidence. Submit a fresh report.');
            identities.push({ repository, root, branch: state.branch, before });
            repositories.push({ repository, branch: state.branch, head: state.head, files: [...files].sort(([a], [b]) => a.localeCompare(b)).map(([path, status]) => ({ path, status })).slice(0, 2000) });
        }
        const paths = repositories.flatMap(repository => repository.files.map(file => `${file.status} \`${repository.repository}/${file.path.replace(/[`\r\n]/g, '').slice(0, 240)}\``));
        return { fingerprint: createHash('sha256').update(JSON.stringify(identities)).digest('hex'), data: { repositories },
            ...(repositories.length ? { summary: '**Changed files · Git**\n' + (paths.length ? paths.slice(0, 30).map(path => '- ' + path).join('\n') + (paths.length > 30 ? `\n- … ${paths.length - 30} more; see Git diff.` : '') : (repositoriesInScope.length ? 'No source changes in the selected task comparison.' : 'No uncommitted source changes; no task comparison baseline is recorded.')) } : {}) };
    }
}

/** Application composition point shared by execution and the workflow editor. */
export function createWorkflowObservers(workspaces?: TaskWorkspaces): WorkflowObserver[] { return [new RepositoryWorkflowObserver(workspaces)]; }

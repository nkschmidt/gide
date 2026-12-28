import { createHash } from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { lstat, mkdir, realpath } from 'fs/promises';
import { relative, resolve } from 'path';
import { ToolContext } from '../core/contracts';
import { RepositoryWorkspace, TaskWorkspaces, WorkspaceRepository } from '../core/task-workspaces';
import { SafeToolError } from '../core/tool-errors';
import { ResourceLockManager } from '../core/resource-locks';
import { resourceLocks } from '../storage/mutation-queue';
import { projectDirectory, readProjectText, writeProjectText } from '../storage/project-files';
import { RepositoryAccess } from '../../repositories/lifecycle';
import { gitLayout, validateGitMetadata } from './git-layout';
const exec = promisify(execFile);
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
/** Creates only detached source views. Branch/base/publication decisions remain model actions. */
export class GitTaskWorkspaces implements TaskWorkspaces {
    readonly instructions = 'TASK WORKSPACES: Repository tools, Shell and installed processes resolve repositories in a separate task worktree retained across workflow continuations and executions. New views start detached at the connected checkout committed HEAD; this is expected. Choose the agreed base and feature branch within the task view, never change the shared checkout to prepare another task. The project root in context is the metadata root, not a source cwd: use supplied working directories and relative paths, never old absolute checkout paths from history. Uncommitted/ignored source files and dependency directories are not copied. Use configured Environments for variables and perform required dependency setup through approved tools. Research/shared-memory verification uses the original project checkout. Worktrees share Git refs, remotes and stash; do not mutate unrelated branches. Local MCP receives task cwd/roots; third-party servers may ignore roots and retain their own permissions. A workspace is source isolation, not an OS sandbox.';
    constructor(private readonly home: string, private readonly access?: RepositoryAccess, private readonly locks: ResourceLockManager = resourceLocks) {}
    async directory(context: ToolContext): Promise<string> {
        if (!context.taskId || context.workspaceMode === 'project' || context.purpose === 'repository-analysis') return realpath(context.projectPath);
        await mkdir(this.home, { recursive: true, mode: 0o700 });
        if ((await lstat(this.home)).isSymbolicLink()) throw new SafeToolError('Workspace storage must be a real directory.');
        const project = await realpath(context.projectPath);
        return projectDirectory(this.home, [hash({ project, task: context.taskId })], true);
    }
    async resolve(repository: WorkspaceRepository, context: ToolContext): Promise<RepositoryWorkspace> {
        const sourceRoot = await realpath(repository.root);
        if (!context.taskId || context.workspaceMode === 'project' || context.purpose === 'repository-analysis') return { root: sourceRoot, sourceRoot, isolated: false, identity: repository.connectionId || sourceRoot };
        if (!/^[a-z0-9][a-z0-9-]*$/i.test(repository.id)) throw new SafeToolError('Invalid workspace repository ID.');
        const prepare = async () => {
            const project = await realpath(context.projectPath);
            const directory = await this.directory(context);
            const parent = await projectDirectory(directory, ['repositories'], true);
            const root = resolve(parent, repository.id);
            return this.locks.run([{ key: `task-workspace:${directory}:${repository.id}`, mode: 'write' }], context.signal, async () => {
                const source = await gitLayout(sourceRoot);
                const info = await lstat(source.common);
                const binding = { project, task: context.taskId!, repository: repository.id, sourceRoot, connectionId: repository.connectionId || '', metadata: { device: info.dev, inode: info.ino, createdAt: info.birthtimeMs } };
                const identity = hash(binding), name = `${repository.id}.json`;
                const text = await readProjectText(directory, [], name);
                if (text) {
                    const saved = JSON.parse(text);
                    if (saved.identity !== identity || JSON.stringify(saved.binding) !== JSON.stringify(binding)) throw new SafeToolError('This task workspace belongs to a different repository connection. Existing work was preserved; use a new task for the new connection.');
                    if (relative(await realpath(root), root) !== '') throw new SafeToolError('Task workspace root changed.');
                    await gitLayout(root, sourceRoot);
                    return { root, sourceRoot, isolated: true, identity };
                }
                return this.locks.run([{ key: `git-worktrees:${source.common}`, mode: 'write' }], context.signal, async () => {
                    await validateGitMetadata(source.common, context.signal);
                    const environment = { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))), GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null', GIT_TERMINAL_PROMPT: '0' };
                    const command = async (args: string[]) => (await exec('git', ['--no-pager', '-C', sourceRoot, '-c', 'core.hooksPath=/dev/null', ...args], { env: environment, signal: context.signal, timeout: 120000, maxBuffer: 1024 * 1024 })).stdout;
                    let exists = false;
                    try { const entry = await lstat(root); if (!entry.isDirectory() || entry.isSymbolicLink()) throw new SafeToolError('Unmanaged workspace contents were preserved.'); exists = true; }
                    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
                    if (!exists) {
                        // Checkout may invoke filters, so explicitly disable every local filter driver.
                        let keys = '';
                        try { keys = await command(['config', '--local', '--no-includes', '--name-only', '--get-regexp', '^filter\\..*\\.(process|smudge|clean|required)$']); }
                        catch (error) { if ((error as {code?: unknown}).code !== 1) throw error; }
                        const filters = new Set(keys.trim().split(/\r?\n/).filter(Boolean).map(key => {
                            if (!/^filter\.[a-z0-9._/-]+\.(process|smudge|clean|required)$/i.test(key)) throw new SafeToolError('Unsupported checkout filter name. Nothing was executed.');
                            return key.slice(0, key.lastIndexOf('.'));
                        }));
                        const overrides = [...filters].flatMap(key => ['-c', `${key}.process=`, '-c', `${key}.smudge=`, '-c', `${key}.clean=`, '-c', `${key}.required=false`]);
                        await command([...overrides, 'worktree', 'add', '--detach', '--', root, 'HEAD']);
                    }
                    if (exists) {
                        await gitLayout(root, sourceRoot);
                        const index = resolve((await gitLayout(root, sourceRoot)).directory, 'index');
                        if (!(await lstat(index)).isFile()) throw new SafeToolError('Incomplete task workspace; existing files were preserved.');
                        const state = await exec('git', ['-C', root, '-c', 'core.fsmonitor=false', 'status', '--porcelain=v1'], { env: environment, signal: context.signal, timeout: 10000 });
                        if (state.stdout.trim()) throw new SafeToolError('Unrecorded workspace contains changes. Existing work was preserved.');
                    }
                    // A crash between Git registration and the manifest is recoverable only for this exact backlink.
                    if (relative(await realpath(root), root) !== '') throw new SafeToolError('Workspace root changed during preparation.');
                    await gitLayout(root, sourceRoot);
                    await writeProjectText(directory, [], name, JSON.stringify({ identity, binding }));
                    return { root, sourceRoot, isolated: true, identity };
                });
            });
        };
        return this.access ? this.access.withLease(context.projectPath, repository.id, context.signal, prepare) : prepare();
    }
}

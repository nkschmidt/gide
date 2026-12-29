import { gitDirectories } from './git-tools';
import { GitAuthenticationSource, hostGitAuthentication } from './git-authentication';
import { createHash } from 'crypto';
import { readFile, lstat, realpath } from 'fs/promises';
import { resolve, isAbsolute, dirname } from 'path';
import { ToolContext, ToolExecutor } from '../core/contracts';
import { commandFlagAccess, ToolAccess } from '../core/tool-access';
import { isReadOnly } from '../core/command-analysis';
import { analyzeGitCommand, parseGitCommand } from './command-profiles';
import { SafeToolError, within } from './file-tools';
import { git, gitRoot, gitState, repositoryAccess } from './git-tools';
import { sourceIdentity } from './git-snapshot';
import { runNative, nativeExecutable } from './native-process';
import { nativeProcessResults } from './native-process-results';

const hash = (text: string | Buffer) => createHash('sha256').update(text).digest('hex');
// These families change repository boundaries/configuration or delegate to external programs.
const boundaryCommands = new Set(['init', 'clone', 'config', 'worktree', 'submodule', 'subtree', 'archive', 'bundle', 'fast-import', 'fast-export', 'daemon', 'shell', 'help', 'web--browse', 'instaweb', 'mergetool', 'difftool', 'send-email', 'credential', 'credential-cache', 'credential-store', 'http-backend', 'upload-pack', 'receive-pack', 'upload-archive', 'remote', 'replace']);
const handlerOptions = ['--git-dir', '--work-tree', '--namespace', '--exec-path', '--config-env', '--config', '--super-prefix', '--separate-git-dir', '--global', '--system', '--file', '--blob', '--ext-diff', '--textconv', '--exec', '--upload-pack', '--receive-pack', '--filters', '--filter', '--to-command', '--remote', '--recurse-submodules', '--strategy', '--strategy-option', '--gpg-sign', '--sign', '--verify-signatures', '--show-signature', '--open-files-in-pager'];
export function gitArguments(value: unknown): string[] {
    if (!Array.isArray(value) || value.length < 1 || value.length > 100 || value.some(arg => typeof arg !== 'string' || arg.length > 8000 || /[\0\r\n]/.test(arg)) || JSON.stringify(value).length > 24000 || !/^[a-z][a-z0-9-]*$/.test(value[0])) throw new SafeToolError('Pass a Git subcommand followed by literal arguments. Global options and aliases are not accepted.');
    const args = value as string[];
    if (['verify-commit', 'verify-tag', 'interpret-trailers'].includes(args[0]) || (args[0] === 'bisect' && args[1] === 'run')) throw new SafeToolError('External handler execution is unavailable through this Git tool.');
    if (boundaryCommands.has(args[0])) throw new SafeToolError('This Git command changes repository/configuration boundaries or starts an external handler and is outside this tool boundary.');
    const parsed = parseGitCommand(args);
    if (parsed.parsed.options.some(option => option.effects?.includes('execute'))) throw new SafeToolError('External handlers and interactive editors are unavailable through this Git tool.');
    let pathsOnly = false;
    for (const arg of args.slice(1)) {
        if (arg === '--' && !pathsOnly) { pathsOnly = true; continue; }
        const part = !pathsOnly && arg.includes('=') ? arg.slice(arg.indexOf('=') + 1) : arg;
        const option = arg.split('=')[0];
        if (isAbsolute(part) || /^[a-z]:[\\/]/i.test(part) || /(^|[\\/])\.\.([\\/]|$)/.test(part) || part.split(/[\\/]/).includes('.git') || arg.includes('::') || /^file:/i.test(part) || (!pathsOnly && option.startsWith('--') && option.length > 2 && handlerOptions.some(name => name.startsWith(option)))) throw new SafeToolError('Arguments may not override repository/configuration paths, select external handlers, execute commands or address files outside the registered repository.');
    }
    for (const option of parsed.parsed.options) {
        const value = option.value;
        if (value && (isAbsolute(value) || /^[a-z]:[\\/]/i.test(value) || /(^|[\\/])\.\.([\\/]|$)/.test(value) || value.split(/[\\/]/).includes('.git'))) throw new SafeToolError('Git option values may not address files outside the registered repository or Git configuration.');
    }
    return [...args];
}
export function gitCategory(args: string[]): string { return analyzeGitCommand(args).category; }
export class GitCommand implements ToolExecutor {
    readonly results=nativeProcessResults;
    readonly concurrency = 'parallel-read' as const;
    constructor(private readonly authentication:GitAuthenticationSource=hostGitAuthentication) { }
    readonly access: ToolAccess = commandFlagAccess({ categories: [
        { id: 'read', label: 'Read repository state', defaultDecision: 'allow' }, { id: 'local', label: 'Change local Git state / other commands', defaultDecision: 'ask' },
        { id: 'remote-read', label: 'Read remote references', defaultDecision: 'allow' },
        { id: 'fetch', label: 'Fetch objects and update local references', defaultDecision: 'allow' },
        { id: 'integrate', label: 'Pull and integrate into the working branch', defaultDecision: 'ask' }, { id: 'publish', label: 'Push changes', defaultDecision: 'ask' }, { id: 'destructive', label: 'Potential data loss / forced operations', defaultDecision: 'ask' }
    ], analyze: args => { const operation = analyzeGitCommand(gitArguments(args.arguments)); return { ...operation, resources: [{ type: 'repository-source', id: String(args.repository), change: isReadOnly(operation) ? 'read' as const : 'update' as const }] }; }, classify: args => analyzeGitCommand(gitArguments(args.arguments)).category });
    readonly definition = { name: 'git', description: 'Run a Git subcommand with literal arguments inside a registered repository. Policy controls read/local/remote-read/fetch/integrate/publish/destructive categories. Additional flags are governed by the method’s Unrecognized command flags rule; Allow does not override command permissions or technical boundaries. Propose actionable Git operations with this tool instead of telling the user to execute them manually. Mutations usually require exact command approval. Network operations use this computer’s configured Git credential helpers and SSH agent; account access and tool approval are separate. No shell, path/config overrides, aliases, hooks, external diff/filter/merge handlers, interactive editors, repository management or submodules. A cwd is not host isolation. Review status and the actual diff against the task base before staging or committing; task decisions belong to the workflow, not this adapter. Result contains actual exit code, bounded output and state. Never claim success from user prose.', parameters: { type: 'object', properties: { repository: { type: 'string' }, arguments: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 100 } }, required: ['repository', 'arguments'], additionalProperties: false } };
    available(context: ToolContext): boolean { return context.purpose !== 'repository-analysis'; }
    private async inspect(args: Record<string, unknown>, context: ToolContext): Promise<Record<string, unknown>> {
        if (Object.keys(args).sort().join(',') !== 'arguments,repository') throw new SafeToolError('Pass repository and arguments only.');
        const argv = gitArguments(args.arguments); const root = await gitRoot(args.repository, context); const operation = analyzeGitCommand(argv); const category = operation.category; const readOnly = isReadOnly(operation);
        let pathsOnly = false;
        for (const arg of [...argv.slice(1), ...parseGitCommand(argv).parsed.options.flatMap(option => option.value === undefined ? [] : [option.value])]) {
            if (arg === '--' && !pathsOnly) { pathsOnly = true; continue; }
            if (!pathsOnly && arg.startsWith('-') && !arg.includes('=')) continue;
            const value = !pathsOnly && arg.includes('=') ? arg.slice(arg.indexOf('=') + 1) : arg;
            if (!value || /^(https|ssh):\/\//.test(value) || /^[^/]+@[^:]+:/.test(value)) continue;
            let candidate = resolve(root, value);
            while (within(root, candidate)) { try { if (!within(root, await realpath(candidate))) throw new SafeToolError('Git arguments may not follow a link outside the repository.'); break; } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT' && (error as NodeJS.ErrnoException).code !== 'ENOTDIR') throw error; const parent = dirname(candidate); if (parent === candidate) break; candidate = parent; } }
        }
        // Only native built-in commands; repository aliases cannot turn an unknown command into shell execution.
        const builtins = (await git(root, ['--list-cmds=builtins'], context)).split(/\s+/);
        if (!builtins.includes(argv[0])) throw new SafeToolError('Unknown Git built-in. Aliases and external Git plugins are not executed.');
        const directories = await gitDirectories(args.repository, context);
        const config = await readFile(resolve(directories.common, 'config'), 'utf8');
        if (/^\s*\[\s*(filter|diff|merge)\s+"/im.test(config)) throw new SafeToolError('Repository config defines custom filters/diff/merge drivers. This host runner cannot execute them within its technical boundary.');
        for (const name of ['rebase-merge/git-rebase-todo', 'rebase-merge/done']) {
            try { if (/^\s*(exec|x)\s/m.test(await readFile(resolve(directories.directory, name), 'utf8'))) throw new SafeToolError('Saved rebase instructions contain external commands. Resolve them manually before continuing.'); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
        }
        const state = await gitState(root, context);
        if (['switch', 'checkout'].includes(argv[0])) {
            if (!state.clean) throw new SafeToolError('Branch switching requires a clean working tree. Inspect changes and resolve them with the user; nothing was stashed or discarded.');
            for (const entry of ['MERGE_HEAD', 'rebase-merge', 'rebase-apply', 'CHERRY_PICK_HEAD', 'REVERT_HEAD']) { try { await lstat(resolve(directories.directory, entry)); throw new SafeToolError('Finish or explicitly abort the in-progress Git operation before switching.'); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; } }
        }
        const fingerprint = readOnly ? state.fingerprint : await sourceIdentity(String(args.repository), context);
        const parsed = parseGitCommand(argv).parsed;
        const operands = parsed.operands.slice(0, parsed.operands.length - parsed.literalOperands.length);
        const candidates = [...new Set([state.branch, `origin/${state.branch}`, 'HEAD', ...(argv[0] === 'stash' ? ['refs/stash'] : []), ...operands.flatMap(value => value.replace(/^\+/, '').split(':')), ...parsed.options.filter(option => ['--source', '--onto'].includes(option.name)).map(option => option.value || '')])].filter(value => value && !value.startsWith('-')).map(value => value.split(/[~^]/, 1)[0].split('@{', 1)[0]);
        const allRefs = readOnly ? '' : await git(root, ['for-each-ref', '--format=%(refname) %(objectname)'], context);
        const refs = allRefs.split('\n').filter(line => candidates.some(value => value.includes('*') || line.startsWith(value + ' ') || ['refs/heads/', 'refs/tags/', 'refs/remotes/'].some(prefix => line.startsWith(prefix + value + ' ')))).join('\n');
        const index = await readFile(resolve(directories.directory, 'index')).catch(() => Buffer.alloc(0));
        const executable = await nativeExecutable('git');
        const authenticationMode = operation.effects.includes('network') ? 'host' : 'none';
        const authenticationRevision=(await this.authentication.resolve(root,context.signal,authenticationMode)).revision;
        return { root, executable, authenticationMode, authenticationRevision, arguments: argv, category, operation, branch: state.branch, head: state.head, clean: state.clean, fingerprint, metadata: hash(config + refs + hash(index)) };
    }
    async prepare(args: Record<string, unknown>, context: ToolContext): Promise<Record<string, unknown>> {
        const target = await this.inspect(args, context);
        return { scope: 'registered-git-command', target, review: { kind: 'git', repository: args.repository, ...target, warning: target.category === 'destructive' ? 'Potential loss of local work, branch history or remote changes. Review the exact arguments before allowing.' : 'Runs Git locally with your user permissions. Network commands contact the configured remote. Bounded output is returned to the external model.' } };
    }
    async execute(args: Record<string, unknown>, prepared: Record<string, unknown>, context: ToolContext): Promise<string> {
        return repositoryAccess(args.repository, context, this.access.analyze!(args, prepared), async () => {
            const target = await this.inspect(args, context);
            if (JSON.stringify(target) !== JSON.stringify(prepared.target)) throw new SafeToolError('Repository, source or Git state changed after review. Request this Git action again.');
            const root = String(target.root); const argv = target.arguments as string[];
            const connection=await this.authentication.resolve(root,context.signal,target.authenticationMode as 'host'|'none');
            if(target.authenticationRevision&&connection.revision!==target.authenticationRevision)throw new SafeToolError('Host Git authentication configuration changed after review. Request the operation again.');
            const environment={...connection.environment(), GIT_OPTIONAL_LOCKS:'0'};
            const controls = ['--literal-pathspecs', '--no-pager', '-C', root, '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'core.untrackedCache=false', '-c', 'core.pager=cat', '-c', 'core.editor=false', '-c', 'sequence.editor=false', '-c', 'diff.external=', '-c', 'core.attributesFile=/dev/null', '-c', 'credential.interactive=false', '-c', 'core.sshCommand=ssh -o BatchMode=yes', '-c', 'protocol.ext.allow=never', '-c', 'protocol.file.allow=never', '-c', 'submodule.recurse=false', '-c', 'fetch.recurseSubmodules=false', '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-c', 'commit.gpgSign=false', '-c', 'tag.gpgSign=false', '-c', 'rebase.instructionFormat=%s', '-c', 'log.showSignature=false', '-c', 'merge.verifySignatures=false'];
            const command = [...argv]; if (['diff', 'show', 'log'].includes(argv[0])) command.splice(1, 0, '--no-ext-diff', '--no-textconv');
            const result = await runNative({ program: (target.executable as { path: string }).path, arguments: [...controls, ...command], cwd: root, environment, environmentMode:'explicit', execution:context.execution, timeoutMs: 120000, outputLimit: 12000 }, context.signal);
            return JSON.stringify({ repository: args.repository, arguments: argv, ...result,output:connection.redact(result.output),...(result.state==='failed'&&/unable to get password|could not read (?:Username|Password)|authentication failed|permission denied \(publickey\)/i.test(result.output)?{connectionProblem:{kind:'authentication',instructions:'Sign in using this computer’s configured Git credential manager or SSH agent, then retry. Do not put passwords or tokens in chat.'}}:{}) });
        });
    }
}

import { ToolResultSemantics } from '../core/tool-results';
import { ConversationBlock } from '../../../common/conversation-content';
import { createHash } from 'crypto';
import { mkdtemp, mkdir, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { ToolContext, ToolExecutor, ToolRegistry } from '../core/contracts';
import { scopeAccess } from '../core/tool-access';
import { SafeToolError } from './file-tools';
import { nativeExecutable, runNative } from './native-process';
import { resolveRepositoryTarget } from './repository-tools';
import { sourceIdentity } from './git-snapshot';
import { repositoriesAccess } from './git-tools';
import { BatchNode, executeBatch, validateBatch } from '../core/batch-operations';
import { publishReviewedOutput } from '../core/execution-context';

export interface BashHost { platform: string; environment: NodeJS.ProcessEnv; executable: typeof nativeExecutable; }
export async function resolveBash(host: BashHost = { platform: process.platform, environment: process.env, executable: nativeExecutable }): Promise<{ path: string; digest: string }> {
    // Never use WSL: its filesystem and working-directory semantics differ from the host.
    const candidates = host.platform === 'win32' ? [
        ...(host.environment.ProgramFiles ? [join(host.environment.ProgramFiles, 'Git', 'bin', 'bash.exe')] : []),
        ...(host.environment.LOCALAPPDATA ? [join(host.environment.LOCALAPPDATA, 'Programs', 'Git', 'bin', 'bash.exe')] : []), 'bash.exe'
    ] : host.platform === 'darwin' ? ['/bin/bash', 'bash'] : ['bash'];
    for (const candidate of candidates) { try { const executable = await host.executable(candidate); if (host.platform === 'win32' && /[\\/]Windows[\\/](?:System32|Sysnative)[\\/]/i.test(executable.path)) continue; return executable; } catch { /* Next installed Bash. */ } }
    throw new SafeToolError('Bash is unavailable. Install Bash on Linux or Git for Windows / MSYS2 on Windows, then restart the IDE. WSL and PowerShell are not substituted.');
}
const digest = (script: string) => createHash('sha256').update(script).digest('hex');
export interface ShellOperation extends BatchNode { repository: string; script: string; }
export function shellOperations(args: Record<string, unknown>): ShellOperation[] {
    if (Object.keys(args).join(',') !== 'operations' || !Array.isArray(args.operations)) throw new SafeToolError('Pass operations: an array of named Bash scripts. The single-script input is not supported.');
    const operations = args.operations as ShellOperation[];
    if (operations.some(operation => !operation || typeof operation !== 'object' || Object.keys(operation).sort().join(',') !== 'dependsOn,id,repository,script' || typeof operation.repository !== 'string' || !operation.repository.trim() || operation.repository.length > 100 || typeof operation.script !== 'string' || !operation.script.trim() || operation.script.includes('\0')) || operations.reduce((size, operation) => size + Buffer.byteLength(operation.script), 0) > 4096) throw new SafeToolError('Each operation needs id, repository, script and dependsOn. Combined scripts may not exceed 4 KiB.');
    try { validateBatch(operations); } catch (error) { throw new SafeToolError((error as Error).message); }
    return structuredClone(operations);
}
/** Host Bash batch adapter. Middleware owns the single preflight assessment and approval escalation. */
export class ShellTool implements ToolExecutor {
    readonly results: ToolResultSemantics = {
        conversation: action => {
            const operations = Array.isArray(action.args.operations) ? action.args.operations as ShellOperation[] : [];
            const blocks: ConversationBlock[] = operations.map(operation => ({ kind: 'details', title: `Script · ${operation.id} · ${operation.repository}`, blocks: [{ kind: 'code', language: 'bash', text: operation.script }] }));
            if (action.result !== undefined) {
                try {
                    const value = JSON.parse(action.result);
                    if (!Array.isArray(value.operations)) throw Error();
                    for (const result of value.operations) blocks.push({ kind: 'details', title: `Result · ${result.id} · ${result.state}${Number.isInteger(result.exitCode) ? ' · Exit ' + result.exitCode : ''}${result.truncated ? ' · Output truncated' : ''}`, blocks: [{ kind: 'code', language: 'text', text: result.output || result.error || (result.blockedBy?.length ? 'Blocked by: ' + result.blockedBy.join(', ') : '(No output)') }] });
                } catch { blocks.push({ kind: 'details', title: 'Result', blocks: [{ kind: 'code', language: 'text', text: action.result }] }); }
            }
            return blocks;
        }
    };
    readonly approvalDelegation = 'forbidden' as const;
    readonly middleware = [{ id: 'local-model-review', configuration: { inputArgument: 'operations', itemInputArgument: 'script', itemIdArgument: 'id', itemContextArguments: ['repository', 'dependsOn'] } }];
    readonly access = scopeAccess({ execute: 'ask' }, () => 'execute', ['execute', 'unknown']);
    readonly definition = { name: 'shell_run', description: 'Run a bounded batch of Bash operations in registered repositories. Always pass operations[], even for one script. Submit independent operations together with dependsOn:[]; they run in parallel (up to 4). Declare dependencies by operation ID; failed dependencies skip downstream operations. Combine tightly related commands in one script using explicit failure handling. Choose independence yourself; do not parallelize conflicting writes or bypass workflow order. Prefer batched Files tools for search, reading and focused edits. One local model assessment covers the WHOLE batch before any process starts; Ask or grounded dangerous findings require one approval of the exact complete batch. Deny blocks the batch. Changing any operation, dependency, repository or environment invalidates approval. Allow permits ordinary builds, tests and runs. No post-execution AI output scan. Separate Bash processes with user permissions; cwd is not isolation. No secret literals. Bash must be installed; no WSL/PowerShell fallback. Maximum 8 operations, 4 KiB combined scripts, 120 seconds for the whole batch and 32 KiB combined process output (equally divided). All operations use the invocation environment. Results are ordered and labelled by operation ID; each process has its own working directory and temporary home. Cancellation stops all active process groups; completed effects are not rolled back.', parameters: { type: 'object', properties: { operations: { type: 'array', minItems: 1, maxItems: 8, items: { type: 'object', properties: { id: { type: 'string', pattern: '^[a-zA-Z][a-zA-Z0-9_-]{0,39}$' }, repository: { type: 'string', minLength: 1, maxLength: 100 }, script: { type: 'string', description: 'Bash script text. Use variable references; no secret literals.' }, dependsOn: { type: 'array', maxItems: 7, items: { type: 'string' }, description: 'IDs that must finish successfully first; [] for independent operations.' } }, required: ['id', 'repository', 'script', 'dependsOn'], additionalProperties: false } } }, required: ['operations'], additionalProperties: false } };
    constructor(private readonly runner = runNative, private readonly bash = resolveBash) { }
    available(context: ToolContext): boolean { return context.purpose !== 'repository-analysis' && !!context.taskId; }
    private async binding(args: Record<string, unknown>, context: ToolContext) {
        if (!this.available(context)) throw new SafeToolError('Shell requires a task chat and successful preflight review.');
        const operations = shellOperations(args), executable = await this.bash();
        const repositories = [];
        for (const repository of [...new Set(operations.map(operation => operation.repository))].sort()) {
            const target = await resolveRepositoryTarget({ repository, path: '.', offset: 0 }, context);
            repositories.push({ repository: target.id, root: target.root, source: await sourceIdentity(target.id, context) });
        }
        context.signal.throwIfAborted();
        return { operationsDigest: digest(JSON.stringify(operations)), executable, repositories, taskId: context.taskId };
    }
    async prepare(args: Record<string, unknown>, context: ToolContext): Promise<Record<string, unknown>> {
        const binding = await this.binding(args, context);
        return { scope: 'execute', binding, review: { kind: 'script-batch', operations: shellOperations(args), warning: 'Runs with your user permissions. Working directories do not restrict filesystem or network access. One assessment and any approval cover the exact entire batch. No post-execution AI scan. Completed effects are not rolled back.' } };
    }
    async execute(args: Record<string, unknown>, prepared: Record<string, unknown>, context: ToolContext): Promise<string> {
        const operations = shellOperations(args);
        return repositoriesAccess(operations.map(operation => operation.repository), context, { category: 'execute', effects: ['execute', 'unknown'] }, async () => {
            const binding = await this.binding(args, context);
            if (JSON.stringify(binding) !== JSON.stringify(prepared.binding)) throw new SafeToolError('Batch scripts, dependencies, Bash executable, repository or source changed after review. Request a fresh review.');
            const timeout = new AbortController(), signal = AbortSignal.any([context.signal, timeout.signal]);
            const started = Date.now(), timer = setTimeout(() => timeout.abort(), 120000);
            const finished: Record<string, unknown>[] = [];
            try {
                const results = await executeBatch(operations, signal, 4, async operation => {
                    const repository = binding.repositories.find(item => item.repository === operation.repository)!;
                    const home = await mkdtemp(join(tmpdir(), 'gide-shell-'));
                    try {
                        await mkdir(join(home, 'tmp')); await mkdir(join(home, 'cache'));
                        const environment: NodeJS.ProcessEnv = {};
                        for (const key of ['PATH', 'SystemRoot', 'WINDIR', 'COMSPEC', 'PATHEXT', 'LANG', 'LC_ALL']) if (process.env[key]) environment[key] = process.env[key];
                        Object.assign(environment, { HOME: home, USERPROFILE: home, TMPDIR: join(home, 'tmp'), TMP: join(home, 'tmp'), TEMP: join(home, 'tmp'), XDG_CACHE_HOME: join(home, 'cache') });
                        signal.throwIfAborted();
                        const result = await this.runner({ program: binding.executable.path, arguments: ['--noprofile', '--norc', '-e', '-o', 'pipefail', '-s', '--'], cwd: repository.root, environment, timeoutMs: Math.max(1, 120000 - (Date.now() - started)), outputLimit: Math.floor(32768 / operations.length), input: operation.script, onStopping: () => undefined }, signal);
                        return { succeeded: result.state === 'passed' && result.exitCode === 0, value: result };
                    } catch {
                        return { succeeded: false, value: { state: signal.aborted ? 'cancelled' as const : 'failed' as const, exitCode: null, signal: null, output: '', truncated: false, error: 'Bash could not complete. Check repository state before retrying; completed effects are not rolled back.' } };
                    } finally { await rm(home, { recursive: true, force: true }).catch(() => undefined); }
                }, result => {
                    const item = { id: result.id, repository: operations.find(operation => operation.id === result.id)!.repository, state: result.state, ...result.value, ...(result.blockedBy ? { blockedBy: result.blockedBy } : {}) };
                    finished.push(item);
                    publishReviewedOutput(() => context.execution?.output(Buffer.from(`\n[${item.id} · ${item.state}]\n${item.output || ''}\n`)));
                    context.execution?.update({ result: JSON.stringify({ operations: finished }).slice(0, 12000), resultTruncated: JSON.stringify({ operations: finished }).length > 12000 });
                });
                const state = context.signal.aborted ? 'cancelled' : timeout.signal.aborted || results.some(result => result.value?.state === 'timed_out') ? 'timed_out' : results.every(result => result.state === 'succeeded') ? 'passed' : 'failed';
                context.execution?.update({ state, exitCode: state === 'passed' ? 0 : null });
                return JSON.stringify({ state, operations: results.map(result => finished.find(item => item.id === result.id)!), repositories: await Promise.all(binding.repositories.map(async repository => { if (context.signal.aborted) return { repository: repository.repository, sourceCheckSkipped: true }; try { return { repository: repository.repository, sourceChanged: repository.source !== await sourceIdentity(repository.repository, context) }; } catch { return { repository: repository.repository, sourceCheckFailed: true }; } })) });
            } finally { clearTimeout(timer); }
        });
    }
}
export function registerShellTools(registry: ToolRegistry): void { registry.register(new ShellTool()); }

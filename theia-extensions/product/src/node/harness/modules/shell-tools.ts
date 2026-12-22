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
import { repositoryMutation } from './git-tools';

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
/** The native runner never publishes output. Only locally reviewed output enters the lifecycle. */
export class ShellTool implements ToolExecutor {
    readonly middleware = [{ id: 'local-model-review', configuration: { inputArgument: 'script', outputField: 'output', minimumRisk: 'high' } }];
    readonly access = scopeAccess({ execute: 'ask' }, () => 'execute', ['execute', 'unknown']);
    readonly definition = { name: 'shell_run', description: 'Run a Bash script in a registered repository. Local model reviews the script, then the user MUST approve the exact script in chat. Output is withheld until local secret redaction succeeds. Separate host process with user permissions; cwd is NOT filesystem/network isolation. Prefer scoped Files/Git tools. Never include secret literals. Bash must be installed; no PowerShell or WSL fallback. Maximum 4 KiB script, 120 seconds, 32 KiB output. Stop terminates the process group; completed effects are not rolled back.', parameters: { type: 'object', properties: { repository: { type: 'string' }, script: { type: 'string', description: 'Bash script, not a path. No secret literals.' } }, required: ['repository', 'script'], additionalProperties: false } };
    constructor(private readonly runner = runNative, private readonly bash = resolveBash) { }
    available(context: ToolContext): boolean { return context.purpose !== 'repository-analysis' && !!context.taskId; }
    private async binding(args: Record<string, unknown>, context: ToolContext) {
        if (!context.taskId || !this.available(context)) throw new SafeToolError('Shell requires an explicit approval in a task chat.');
        if (Object.keys(args).sort().join(',') !== 'repository,script' || typeof args.script !== 'string' || !args.script.trim() || args.script.includes('\0') || Buffer.byteLength(args.script) > 4096) throw new SafeToolError('Pass a registered repository and a Bash script up to 4 KiB.');
        const target = await resolveRepositoryTarget({ repository: args.repository, path: '.', offset: 0 }, context);
        const executable = await this.bash(); context.signal.throwIfAborted();
        return { repository: target.id, root: target.root, executable, scriptDigest: digest(args.script), source: await sourceIdentity(target.id, context), taskId: context.taskId };
    }
    async prepare(args: Record<string, unknown>, context: ToolContext): Promise<Record<string, unknown>> {
        const binding = await this.binding(args, context);
        return { scope: 'execute', binding, review: { kind: 'script', script: args.script, repository: binding.repository, warning: 'Runs with your user permissions. The working folder does not restrict filesystem or network access. Local AI review and redaction can miss risks or secrets. Approval applies only to this script. Completed effects are not rolled back.' } };
    }
    async execute(args: Record<string, unknown>, prepared: Record<string, unknown>, context: ToolContext): Promise<string> {
        return repositoryMutation(args.repository, context, async () => {
            const binding = await this.binding(args, context);
            if (JSON.stringify(binding) !== JSON.stringify(prepared.binding)) throw new SafeToolError('Script, Bash executable, repository or source changed after review. Request a fresh review.');
            const home = await mkdtemp(join(tmpdir(), 'gide-shell-'));
            try {
                await mkdir(join(home, 'tmp')); await mkdir(join(home, 'cache'));
                const environment: NodeJS.ProcessEnv = {};
                for (const key of ['PATH', 'SystemRoot', 'WINDIR', 'COMSPEC', 'PATHEXT', 'LANG', 'LC_ALL']) if (process.env[key]) environment[key] = process.env[key];
                Object.assign(environment, { HOME: home, USERPROFILE: home, TMPDIR: join(home, 'tmp'), TMP: join(home, 'tmp'), TEMP: join(home, 'tmp'), XDG_CACHE_HOME: join(home, 'cache') });
                if (JSON.stringify(await this.binding(args, context)) !== JSON.stringify(binding)) throw new SafeToolError('Repository or Bash changed during local readiness review. Request a fresh review.');
                let result;
                try { result = await this.runner({ program: binding.executable.path, arguments: ['--noprofile', '--norc', '-e', '-o', 'pipefail', '-s', '--'], cwd: binding.root, environment, timeoutMs: 120000, outputLimit: 32768, input: String(args.script), onStopping: () => undefined }, context.signal); }
                catch { context.signal.throwIfAborted(); throw new SafeToolError('Bash could not complete. Raw output was withheld. Check repository state before retrying.'); }
                return JSON.stringify({ repository: binding.repository, state: result.state, exitCode: result.exitCode, signal: result.signal, output: result.output, truncated: result.truncated, sourceChanged: binding.source !== await sourceIdentity(binding.repository, context) });
            } finally { await rm(home, { recursive: true, force: true }).catch(() => undefined); }
        });
    }
}
export function registerShellTools(registry: ToolRegistry): void { registry.register(new ShellTool()); }

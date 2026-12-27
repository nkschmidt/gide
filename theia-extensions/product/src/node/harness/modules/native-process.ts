import { StringDecoder } from 'string_decoder';
import { SafeToolError } from './file-tools';
import { currentEnvironment, publishReviewedOutput } from '../../environments/execution-environment';
import { spawn } from 'child_process';
import { createHash } from 'crypto';
import { access, lstat, readFile, realpath } from 'fs/promises';
import { constants } from 'fs';
import { delimiter, isAbsolute, join } from 'path';
export async function nativeExecutable(name: string): Promise<{ path: string; digest: string }> {
    const paths = isAbsolute(name) ? [name] : (process.env.PATH || '').split(delimiter).filter(isAbsolute).flatMap(directory => process.platform === 'win32' ? [join(directory, name), join(directory, name + '.exe')] : [join(directory, name)]);
    for (const candidate of paths) { try { const path = await realpath(candidate); const stat = await lstat(path); if (!stat.isFile() || stat.size > 256 * 1024 * 1024 || /\.(cmd|bat)$/i.test(path)) continue; await access(path, constants.X_OK); return { path, digest: createHash('sha256').update(await readFile(path)).digest('hex') }; } catch { /* Next PATH candidate. */ } }
    throw new Error(`Native executable ${name} is unavailable.`);
}
export interface ProcessRequest { environmentMode?:'inherit'|'explicit'; execution?:Pick<import('../core/tool-executions').ExecutionHandle,'update'>; outputPurpose?: 'protocol' | 'result'; program: string; arguments: string[]; cwd: string; environment: NodeJS.ProcessEnv; timeoutMs: number; outputLimit: number; onOutput?(chunk: Buffer): void; onStdout?(chunk: Buffer): void; onStopping?(): void; input?: string; }
export interface ProcessResult { exitCode: number | null; signal: string | null; state: 'passed' | 'failed' | 'cancelled' | 'timed_out'; output: string; truncated: boolean; }
/** Host process adapter. Cwd is not an OS isolation boundary. */
export function runNative(request: ProcessRequest, signal: AbortSignal): Promise<ProcessResult> {
    const scope = currentEnvironment();
    if (scope && request.environmentMode !== 'explicit') request = { ...request, environment: { ...request.environment, ...scope.variables } };
    signal.throwIfAborted();
    return new Promise((resolveResult, reject) => {
        const resolve=(result:ProcessResult)=>{request.execution?.update({state:result.state,exitCode:result.exitCode,signal:result.signal});resolveResult(result);};
        const child = spawn(request.program, request.arguments, { cwd: request.cwd, env: request.environment, shell: false, detached: process.platform !== 'win32', windowsHide: true, stdio: [request.input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'] });
        // Input is data, never shell arguments. EPIPE is expected if a child exits early.
        child.stdin?.on('error', () => undefined); if (request.input !== undefined) child.stdin?.end(request.input);
        const stdoutDecoder=new StringDecoder('utf8');const stderrDecoder=new StringDecoder('utf8');
        let state: 'cancelled' | 'timed_out' | undefined; let output = ''; let bytes = 0; let truncated = false; let killTimer: ReturnType<typeof setTimeout> | undefined; let error: Error | undefined;
        const kill = (hard: boolean) => { if (!child.pid) return; try { if (process.platform === 'win32') spawn(`${process.env.SystemRoot || 'C:\\Windows'}\\System32\\taskkill.exe`, ['/PID', String(child.pid), '/T', ...(hard ? ['/F'] : [])], { shell: false, windowsHide: true, stdio: 'ignore' }).on('error', () => child.kill()); else process.kill(-child.pid, hard ? 'SIGKILL' : 'SIGTERM'); } catch { /* Already exited. */ } };
        const stop = (reason: 'cancelled' | 'timed_out') => { if (state) return; state = reason; request.onStopping?.(); kill(false); killTimer = setTimeout(() => kill(true), 1500); };
        const abort = () => stop('cancelled'); signal.addEventListener('abort', abort, { once: true }); if (signal.aborted) abort();
        const timer = setTimeout(() => stop('timed_out'), request.timeoutMs);
        const append = (buffer: Buffer, decoder: StringDecoder) => { if (!scope?.snapshot.hasSecrets || request.outputPurpose === 'protocol') request.onOutput?.(buffer); const remaining = request.outputLimit - bytes; const kept = buffer.subarray(0, Math.max(0, remaining)); bytes += kept.length; output += decoder.write(kept); if (buffer.length > remaining) truncated = true; };
        child.stdout!.on('data', buffer => { request.onStdout?.(buffer); append(buffer, stdoutDecoder); }); child.stderr!.on('data', buffer => append(buffer, stderrDecoder)); child.on('error', value => { error = value; });
        child.on('close', (exitCode, exitSignal) => { output += stdoutDecoder.end() + stderrDecoder.end(); clearTimeout(timer); if (killTimer) clearTimeout(killTimer); signal.removeEventListener('abort', abort); kill(true); if (error) reject(error); else if (scope?.snapshot.hasSecrets && request.outputPurpose !== 'protocol') {
                void (async () => { if (truncated) throw new Error('truncated'); const cleaned = (scope.locallyReviewed || scope.preflightReviewed) ? scope.mask(output) : await scope.cleanOutput(output, signal); signal.throwIfAborted(); if(!scope.locallyReviewed)publishReviewedOutput(() => request.onOutput?.(Buffer.from(cleaned))); resolve({ state: state || (exitCode === 0 ? 'passed' : 'failed'), exitCode, signal: exitSignal, output: cleaned, truncated }); })().catch(() => reject(new SafeToolError('Process finished, but protected output handling failed or was truncated. Output withheld; side effects may have occurred. Do not retry automatically.')));
            } else resolve({ state: state || (exitCode === 0 ? 'passed' : 'failed'), exitCode, signal: exitSignal, output, truncated }); });
    });
}

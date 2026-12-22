import { spawn } from 'child_process';
import { StringDecoder } from 'string_decoder';
export interface ProviderProcessRequest {
    program: string; args: string[]; cwd: string; env: NodeJS.ProcessEnv; input?: string;
    timeoutMs: number; maxBytes: number; signal: AbortSignal;
}
export interface ProviderProcessResult { stdout: string; stderr: string; exitCode: number | null; }
export interface ProviderProcess { run(request: ProviderProcessRequest): Promise<ProviderProcessResult>; }
/** No shell, project environment overlay, output persistence, model tools or permission bypass. */
export class NativeProviderProcess implements ProviderProcess {
    run(request: ProviderProcessRequest): Promise<ProviderProcessResult> {
        request.signal.throwIfAborted();
        return new Promise((resolve, reject) => {
            const child = spawn(request.program, request.args, { cwd: request.cwd, env: request.env, shell: false, windowsHide: true, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'] });
            let stdout = ''; let stderr = ''; let bytes = 0; let failure: Error | undefined;
            const out = new StringDecoder('utf8'); const err = new StringDecoder('utf8'); let hardKill: ReturnType<typeof setTimeout> | undefined;
            const kill = (hard: boolean) => {
                if (!child.pid) return;
                if (process.platform === 'win32') spawn(`${process.env.SystemRoot || 'C:\\Windows'}\\System32\\taskkill.exe`, ['/PID', String(child.pid), '/T', ...(hard ? ['/F'] : [])], { shell: false, windowsHide: true, stdio: 'ignore' }).on('error', () => child.kill());
                else try { process.kill(-child.pid, hard ? 'SIGKILL' : 'SIGTERM'); } catch { /* Already stopped. */ }
            };
            const stop = (error: Error) => { if (failure) return; failure = error; kill(false); hardKill = setTimeout(() => kill(true), 1500); };
            const abort = () => stop(new DOMException('The operation was aborted.', 'AbortError'));
            request.signal.addEventListener('abort', abort, { once: true }); if (request.signal.aborted) abort();
            const timer = setTimeout(() => stop(new Error('Provider process timed out.')), request.timeoutMs);
            const append = (chunk: Buffer, decoder: StringDecoder, error: boolean) => {
                bytes += chunk.length; if (bytes > request.maxBytes) { stop(new Error('Provider output exceeded its limit.')); return; }
                const text = decoder.write(chunk); if (error) stderr += text; else stdout += text;
            };
            child.stdout.on('data', chunk => append(chunk, out, false)); child.stderr.on('data', chunk => append(chunk, err, true));
            child.on('error', error => stop(error)); child.stdin.on('error', () => undefined); child.stdin.end(request.input || '');
            child.on('close', exitCode => {
                clearTimeout(timer); if (hardKill) clearTimeout(hardKill); request.signal.removeEventListener('abort', abort); kill(true);
                stdout += out.end(); stderr += err.end(); if (failure) reject(failure); else resolve({ stdout, stderr, exitCode });
            });
        });
    }
}

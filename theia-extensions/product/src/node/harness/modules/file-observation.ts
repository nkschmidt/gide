import { createHash } from 'crypto';
import { constants } from 'fs';
import { lstat, open, realpath } from 'fs/promises';
import { dirname, relative, resolve } from 'path';
import { SafeToolError, within, internalPath } from './file-tools';
/** Absence is established only after checking every existing ancestor in a registered root. */
export async function observeFile(root: string, path: string, signal: AbortSignal): Promise<{ path: string; digest: string | null; state: 'present' | 'absent' }> {
    const requested = resolve(root, path);
    if (!within(root, requested) || internalPath(path)) throw new SafeToolError('Observation is outside the registered repository or addresses Git metadata.');
    let candidate = requested;
    for (;;) {
        signal.throwIfAborted();
        try {
            const canonical = await realpath(candidate);
            if (!within(root, canonical) || internalPath(relative(root, canonical))) throw new SafeToolError('Observation follows a link outside its repository.');
            if (candidate !== requested) return { path: requested, digest: null, state: 'absent' };
            const info = await lstat(requested);
            if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || info.size > 16 * 1024 * 1024) throw new SafeToolError('Observe regular non-linked files up to 16 MiB.');
            const handle = await open(canonical, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
            try {
                const before = await handle.stat(); const hash = createHash('sha256'); const chunk = Buffer.alloc(65536); let bytes = 0;
                for (;;) { signal.throwIfAborted(); const read = await handle.read(chunk, 0, chunk.length, null); if (!read.bytesRead) break; bytes += read.bytesRead; if (bytes > 16 * 1024 * 1024) throw new SafeToolError('Observed file grew beyond its limit.'); hash.update(chunk.subarray(0, read.bytesRead)); }
                const after = await handle.stat(); const current = await lstat(requested);
                if (before.ino !== current.ino || before.dev !== current.dev || before.size !== bytes || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs || after.nlink !== 1 || await realpath(requested) !== canonical) throw new SafeToolError('File changed during observation. Read it again.');
                return { path: canonical, digest: hash.digest('hex'), state: 'present' };
            } finally { await handle.close(); }
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
            const exists = await lstat(candidate).then(() => true, error => { if (error.code === 'ENOENT') return false; throw error; });
            if (exists) throw new SafeToolError('Existing path could not be resolved safely; absence was not established.');
            if (candidate === root) throw new SafeToolError('Registered repository is unavailable.');
            const parent = dirname(candidate); if (parent === candidate || !within(root, parent)) throw new SafeToolError('Cannot verify this path.'); candidate = parent;
        }
    }
}

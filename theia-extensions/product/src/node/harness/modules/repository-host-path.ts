import { lstat, realpath } from 'fs/promises';
import { dirname, isAbsolute, resolve } from 'path';
import { internalPath, SafeToolError, within } from './file-tools';
/** Validate an explicit host path, including the nearest existing ancestor for new outputs. */
export async function repositoryHostPath(root: string, value: string): Promise<void> {
    if (!value || value.includes('\0') || value === '-' || value.startsWith('~') || internalPath(value) || (/^[a-z]:[\\/]/i.test(value) && !isAbsolute(value))) throw new SafeToolError('Use a host path inside the selected registered repository.');
    const requested = resolve(root, value);
    if (!within(root, requested)) throw new SafeToolError('Host filesystem paths must stay inside the selected registered repository.');
    let candidate = requested;
    for (;;) {
        try {
            const canonical = await realpath(candidate); const info = await lstat(canonical);
            if (!within(root, canonical) || internalPath(canonical.slice(root.length)) || (info.isFile() && info.nlink !== 1) || (!info.isFile() && !info.isDirectory())) throw new SafeToolError('Host paths may not follow external links or address linked/special files.');
            return;
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
            const parent = dirname(candidate); if (parent === candidate || !within(root, parent)) throw new SafeToolError('Cannot validate the repository host path.'); candidate = parent;
        }
    }
}

import { createHash } from 'crypto';
import { lstat } from 'fs/promises';
import { resolve } from 'path';
import { ToolContext } from '../core/contracts';
import { SafeToolError } from '../core/tool-errors';
import { resolveRepositoryTarget } from './repository-tools';

/** A research run belongs to one checkout, independently of other project registrations. */
export async function repositoryIdentity(repository: string, context: ToolContext): Promise<{ root: string; revision: string }> {
    const { root, connectionId } = await resolveRepositoryTarget({ repository, path: '.', offset: 0 }, context);
    const metadata = await lstat(resolve(root, '.git'));
    if (!metadata.isDirectory() || metadata.isSymbolicLink()) throw new SafeToolError('Repository analysis requires a real Git metadata directory inside the connected checkout.');
    context.signal.throwIfAborted();
    const revision = createHash('sha256').update(JSON.stringify({ repository, root, ...(connectionId ? { connectionId } : {}), device: metadata.dev, inode: metadata.ino, createdAt: metadata.birthtimeMs })).digest('hex');
    return { root, revision };
}

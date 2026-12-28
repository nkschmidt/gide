import { lstat, readFile, readdir, realpath } from 'fs/promises';
import { resolve, relative, isAbsolute, sep } from 'path';
import { SafeToolError } from '../core/tool-errors';
const inside = (root: string, value: string) => { const part = relative(root, value); return part !== '..' && !part.startsWith('..' + sep) && !isAbsolute(part); };
export interface GitLayout { directory: string; common: string; }
/** Worktree control files must form an exact, real backlink to the trusted common metadata. */
export async function gitLayout(root: string, sourceRoot = root): Promise<GitLayout> {
    const file = resolve(root, '.git'), entry = await lstat(file);
    if (entry.isSymbolicLink()) throw new SafeToolError('Git metadata may not be a symbolic link.');
    if (entry.isDirectory()) {
        if (root !== sourceRoot) throw new SafeToolError('The task workspace no longer belongs to its repository.');
        return { directory: await realpath(file), common: await realpath(file) };
    }
    if (!entry.isFile() || entry.nlink !== 1 || entry.size > 4096 || root === sourceRoot) throw new SafeToolError('Use a registered checkout or an IDE-managed task worktree.');
    const match = /^gitdir: ([^\r\n\0]+)\r?\n?$/.exec(await readFile(file, 'utf8'));
    if (!match) throw new SafeToolError('Invalid worktree Git control file.');
    const common = await realpath(resolve(sourceRoot, '.git'));
    const directory = resolve(root, match[1]);
    if (!inside(resolve(common, 'worktrees'), directory) || directory === resolve(common, 'worktrees') || relative(await realpath(directory), directory) !== '' || !(await lstat(directory)).isDirectory()) throw new SafeToolError('Worktree metadata is outside its registered repository.');
    const readControl = async (name: string) => {
        const path = resolve(directory, name), info = await lstat(path);
        if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || info.size > 4096) throw new SafeToolError('Invalid worktree metadata.');
        return (await readFile(path, 'utf8')).trim();
    };
    if (await realpath(resolve(directory, await readControl('commondir'))) !== common || await realpath(resolve(directory, await readControl('gitdir'))) !== await realpath(file)) throw new SafeToolError('Worktree metadata backlink changed.');
    return { directory, common };
}
export async function validateGitMetadata(common: string, signal: AbortSignal): Promise<void> {
    let count = 0;
    const walk = async (path: string): Promise<void> => {
        signal.throwIfAborted(); if (++count > 30000) throw new SafeToolError('Git metadata exceeds the bounded inspection limit.');
        try {
            const entry = await lstat(path);
            if (entry.isSymbolicLink() || !inside(common, await realpath(path))) throw new SafeToolError('Git metadata must not contain links outside or inside the repository.');
            if (entry.isDirectory()) for (const child of await readdir(path)) await walk(resolve(path, child));
            else if (!entry.isFile() || (entry.nlink > 1 && !path.startsWith(resolve(common, 'objects') + sep))) throw new SafeToolError('Unsafe Git metadata file.');
        } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    };
    await walk(common);
    const config = await readFile(resolve(common, 'config'), 'utf8');
    if (/^\s*\[\s*(include|includeif|extensions)(\s|\])/im.test(config)) throw new SafeToolError('External Git config includes and extended repository layouts are unsupported.');
    for (const name of ['objects/info/alternates', 'objects/info/http-alternates', 'info/grafts']) {
        try { await lstat(resolve(common, name)); throw new SafeToolError('External object stores and grafts are unavailable.'); }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    }
}

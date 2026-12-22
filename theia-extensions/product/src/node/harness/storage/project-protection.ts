import { basename, dirname, relative, resolve } from 'path';
import { lstat, realpath } from 'fs/promises';
import { protectedProjectPath } from '../../../common/project-structure';
import { readProjectText } from './project-files';

export async function assertRemovableProjectPath(target: string): Promise<void> {
    if (await isIdeBuiltinPath(target) || await isProtectedProjectPath(target, protectedProjectPath)) {
        throw new Error('Project structure is protected. You can edit these files, but cannot delete, rename or move them.');
    }
}

export async function isReadOnlyProjectPath(target: string): Promise<boolean> {
    return await isIdeBuiltinPath(target) || await isProtectedProjectPath(target, path => /^context[\\/]memory(?:[\\/]|$)/i.test(path) || /^tools[\\/]builtin\.[^\\/]+\.json$/i.test(path));
}

export async function assertWritableProjectPath(target: string): Promise<void> {
    if (await isReadOnlyProjectPath(target)) {
        throw new Error('IDE-managed files are read-only. Update generated context through the model context tools; edit tool permissions in Tools.');
    }
}

/** Check both the explorer path and the physical path (including aliases into project storage). */
async function isProtectedProjectPath(target: string, isProtected: (path: string) => boolean): Promise<boolean> {
    const lexical = resolve(target);
    const paths = new Set([lexical]);
    let existing = lexical;
    while (true) {
        try { paths.add(resolve(await realpath(existing), relative(existing, lexical))); break; }
        catch (error) { if (!['ENOENT','ENOTDIR'].includes((error as NodeJS.ErrnoException).code || '')) throw error; const parent = dirname(existing); if (parent === existing) break; existing = parent; }
    }
    for (const path of paths) {
        let parent = path;
        while (true) {
            const workspace = resolve(parent, 'project.theia-workspace');
            try {
                if (isProtected(relative(parent, path)) && (await lstat(workspace)).isFile()) {
                    const config = JSON.parse(await readProjectText(parent, [], 'project.theia-workspace') || '{}');
                    if (Array.isArray(config.folders) && (config.governedProject || Array.isArray(config.governedRepositories))) {
                        return true;
                    }
                }
            } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT' && (error as NodeJS.ErrnoException).code !== 'ENOTDIR') throw error; }
            const next = dirname(parent); if (next === parent) break; parent = next;
        }
    }
    return false;
}

async function isIdeBuiltinPath(target: string): Promise<boolean> {
    const paths = new Set([resolve(target)]); try { paths.add(await realpath(target)); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    for (const path of paths) if (/^builtin\.[a-z0-9._-]+\.json$/i.test(basename(path)) && basename(dirname(path)) === 'tools') {
        const text = await readProjectText(dirname(dirname(path)), [], 'ide-catalog.json');
        if (text) { const marker = JSON.parse(text); if (marker.schemaVersion === 1 && marker.kind === 'ide-tool-catalog') return true; }
    }
    return false;
}

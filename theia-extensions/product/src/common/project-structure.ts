/** Paths protected against deletion, renaming and moving. Repository source files remain ordinary editable files. */
export const projectDirectories = ['changesets', 'context', 'repositories', 'workflows'];
/** Only IDE-owned paths at the project root; never hide similarly named repository files. */
export function hiddenProjectPath(relative: string): boolean {
    const path = relative.replace(/\\/g, '/');
    const [root] = path.split('/');
    return ['tools', 'workflows'].includes(root)
        || ['models.json', 'models.yaml', 'model.yaml', 'project.theia-workspace', 'context/memory/index.json'].includes(path);
}
export function protectedProjectPath(relative: string): boolean {
    const parts = relative.replace(/\\/g, '/').toLowerCase().split('/').filter(Boolean);
    if (!parts.length) return true;
    if (parts.length === 1 && ['project.theia-workspace', 'models.json'].includes(parts[0])) return true;
    if (!projectDirectories.includes(parts[0])) return false;
    return parts[0] !== 'repositories' || parts.length <= 2;
}

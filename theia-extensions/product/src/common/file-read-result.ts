/** Canonical file-read output, shared by evidence consumers and presentation. */
export interface FileReadResult { path: string; content?: string; digest?: string | null; state?: 'present' | 'absent'; error?: string; }
export function fileReadResults(text: string | undefined): FileReadResult[] | undefined {
    if (!text) return undefined;
    try {
        const value = JSON.parse(text) as { files?: unknown };
        if (!Array.isArray(value.files) || value.files.some(file => !file || typeof file.path !== 'string' || (typeof file.content !== 'string' && typeof file.error !== 'string' && !(['present', 'absent'].includes(file.state) && (file.state === 'absent' ? file.digest === null : typeof file.digest === 'string'))) || (file.digest !== undefined && file.digest !== null && typeof file.digest !== 'string'))) return undefined;
        return value.files;
    } catch { return undefined; }
}

/** Presentation derives from raw output; presentation fields never establish success. */
export function fileReadSummaries(action: import('./task-service').Action): import('./task-service').ReadFileSummary[] {
    const files = fileReadResults(action.result);
    if (files) return files.map(file => ({ path: file.path, status: file.error ? 'failed' : 'read', error: file.error }));
    const status = action.state === 'succeeded' ? 'read' : action.state === 'running' ? 'reading' : action.state === 'failed' || action.state === 'interrupted' ? 'failed' : action.state === 'denied' ? 'denied' : action.state === 'cancelled' ? 'cancelled' : 'pending';
    const paths = Array.isArray(action.args.paths) ? action.args.paths.filter((path): path is string => typeof path === 'string') : [];
    return paths.map(path => ({ path, status, error: action.error }));
}

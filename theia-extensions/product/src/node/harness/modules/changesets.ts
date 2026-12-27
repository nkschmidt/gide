import { ChecklistProgress, ChecklistProgressCodec, MarkdownChecklistProgress } from './checklist-progress';
import { createHash } from 'crypto';
import { readdir } from 'fs/promises';
import { readProjectText, writeProjectText } from '../storage/project-files';
import { projectMutations } from '../storage/mutation-queue';
import { SafeToolError } from './file-tools';
import { changesetDirectory } from '../storage/changeset-directory';
export const hashText = (text: string) => createHash('sha256').update(text).digest('hex');
const notesMarker = '\n<!-- governed-execution-notes -->\n';
const progressMarker = '\n<!-- governed-changeset-progress\n';
const reserved = (text: string) => text.includes('<!-- governed-execution-notes') || text.includes('<!-- governed-changeset-progress') || text.includes('<!-- governed-scope:');
function splitDocument(text: string): { plan: string; notes: string; progress?: ChecklistProgress } {
    const [content, encoded] = text.split(progressMarker);
    const separator = content.indexOf(notesMarker);
    const progress = encoded === undefined ? undefined : JSON.parse(encoded.replace(/\n-->\n?$/, '')) as ChecklistProgress;
    if (progress && (!/^[a-f0-9]{64}$/.test(progress.planDigest) || !Array.isArray(progress.baseline) || !progress.baseline.every(mark => [' ', 'x', 'X'].includes(mark)) || !Array.isArray(progress.updates) || progress.updates.some(update => !update || typeof update.id !== 'string' || !/^item-[1-9]\d*$/.test(update.id) || !['pending', 'in_progress', 'implemented', 'done', 'blocked', 'deferred'].includes(update.status) || typeof update.evidence !== 'string' || update.evidence.length > 1000))) throw new SafeToolError('Invalid ChangeSet progress metadata.');
    return { plan: separator < 0 ? content : content.slice(0, separator), notes: separator < 0 ? '' : content.slice(separator + notesMarker.length), progress };
}
function serializeDocument(plan: string, notes: string, progress?: ChecklistProgress): string {
    return plan + (notes ? notesMarker + notes : '') + (progress ? progressMarker + JSON.stringify(progress).replace(/</g, '\\u003c') + '\n-->\n' : '');
}
export interface ChangeScope { repository: string; paths: string[]; baseBranch?: string; }
export function repositoryFilePath(value: unknown): string {
    if (typeof value !== 'string' || !value || value.length > 512 || value.startsWith('/') || value.includes('\\') || value.includes('\0') || value.split('/').some(part => !part || part === '.' || part === '..' || part.toLowerCase() === '.git') || /^[a-z]:/i.test(value)) throw new SafeToolError('Use a file path inside the registered repository, without links, traversal or Git metadata.');
    return value;
}
export class ChangeSetStore {
    constructor(private readonly checklist: ChecklistProgressCodec = new MarkdownChecklistProgress()) {}
    name(value: unknown): string { if (typeof value !== 'string' || !/^[a-z0-9_][a-z0-9._-]{0,99}\.md$/i.test(value) || value.includes('..')) throw new SafeToolError('Use a ChangeSet Markdown filename, without directory components.'); return value; }
    scope(value: unknown): ChangeScope[] {
        if (!Array.isArray(value) || value.length > 20) throw new SafeToolError('Specify up to 20 affected repositories.');
        return value.map(item => { if (!item || typeof item.repository !== 'string' || !/^[a-z0-9][a-z0-9-]*$/i.test(item.repository) || !Array.isArray(item.paths) || item.paths.length > 100 || (item.baseBranch !== undefined && (typeof item.baseBranch !== 'string' || item.baseBranch.length > 100 || (item.baseBranch && !/^[a-z0-9][a-z0-9._/-]*$/i.test(item.baseBranch)) || item.baseBranch.includes('..')))) throw new SafeToolError('Specify repository IDs, exact file paths and an optional agreed base branch.'); return { repository: item.repository, paths: [...new Set<string>(item.paths.map(repositoryFilePath))], ...(item.baseBranch ? { baseBranch: item.baseBranch } : {}) }; });
    }
    async read(project: string, name: unknown): Promise<{ path: string; digest: string; planDigest: string; body: string; plan: string; executionNotes: string; scope: ChangeScope[]; items: import('./checklist-progress').ChecklistItem[]; progressStale: boolean }> {
        await changesetDirectory(project);
        const file = this.name(name); const text = await readProjectText(project, ['changesets'], file, 64000);
        if (text === undefined) throw new SafeToolError('ChangeSet not found.');
        const first = text.split('\n', 1)[0]; const metadata = first.startsWith('<!-- governed-scope: ') && first.endsWith(' -->') ? JSON.parse(first.slice('<!-- governed-scope: '.length, -4)) : undefined;
        const parts = splitDocument(text); const plan = metadata ? parts.plan.slice(first.length).trimStart() : parts.plan;
        const planDigest = hashText(this.checklist.approvalContent(parts.plan, parts.progress));
        const progressStale = !!parts.progress && parts.progress.planDigest !== planDigest;
        return { path: `changesets/${file}`, digest: hashText(text), planDigest, body: text, plan, executionNotes: parts.notes, scope: metadata ? this.scope(metadata) : [], items: this.checklist.items(parts.plan, progressStale ? undefined : parts.progress), progressStale };
    }
    async list(project: string): Promise<{ name: string }[]> { const directory = await changesetDirectory(project); return (await readdir(directory, { withFileTypes: true })).filter(item => item.isFile() && /^[a-z0-9_][a-z0-9._-]{0,99}\.md$/i.test(item.name) && !item.name.includes('..')).slice(0, 200).map(item => ({ name: item.name })); }
    async write(project: string, name: unknown, body: unknown, scope: unknown, expectedDigest: unknown): Promise<{ path: string; digest: string; scope: ChangeScope[] }> {
        const file = this.name(name); const targets = this.scope(scope);
        if (typeof body !== 'string' || !body.trim() || reserved(body) || Buffer.byteLength(body) > 25000 || (expectedDigest !== null && (typeof expectedDigest !== 'string' || !/^[a-f0-9]{64}$/.test(expectedDigest)))) throw new SafeToolError('Provide Markdown plan content only (up to 25,000 bytes), without generated scope headers or execution notes. For updates use the plan field from changeset_read and its full digest.');
        return projectMutations.run(project, async () => {
            await changesetDirectory(project);
            const previous = await readProjectText(project, ['changesets'], file, 64000);
            if ((previous === undefined ? null : hashText(previous)) !== expectedDigest) throw new SafeToolError('ChangeSet changed. Read the current document before updating it.');
            const plan = `<!-- governed-scope: ${JSON.stringify(targets)} -->\n\n${body}`;
            const text = serializeDocument(plan, previous ? splitDocument(previous).notes : '');
            if (Buffer.byteLength(plan) > 30000 || Buffer.byteLength(text) > 64000) throw new SafeToolError('The scoped ChangeSet exceeds 30,000 bytes. Narrow the file list or summarize the plan.');
            await writeProjectText(project, ['changesets'], file, text);
            return { path: `changesets/${file}`, digest: hashText(text), scope: targets };
        });
    }
    async notes(project: string, name: unknown, notes: unknown, expectedDigest: unknown): Promise<{ path: string; digest: string; planDigest: string }> {
        if (typeof notes !== 'string' || Buffer.byteLength(notes) > 10000 || reserved(notes)) throw new SafeToolError('Use at most 10,000 bytes of execution notes.');
        return projectMutations.run(project, async () => {
            const previous = await this.read(project, name); if (previous.digest !== expectedDigest) throw new SafeToolError('ChangeSet changed. Read it again.');
            const parts = splitDocument(previous.body);
            const text = serializeDocument(parts.plan, '\n## Execution notes\n\n' + notes, parts.progress);
            if (Buffer.byteLength(text) > 64000) throw new SafeToolError('ChangeSet exceeds 64,000 bytes. Shorten execution notes or progress evidence.');
            await writeProjectText(project, ['changesets'], this.name(name), text);
            return { path: previous.path, digest: hashText(text), planDigest: previous.planDigest };
        });
    }
    async progress(project: string, name: unknown, updates: unknown, expectedDigest: unknown, expectedPlanDigest: unknown): Promise<{ path: string; digest: string; planDigest: string; items: import('./checklist-progress').ChecklistItem[] }> {
        return projectMutations.run(project, async () => {
            const previous = await this.read(project, name);
            if (previous.digest !== expectedDigest || previous.planDigest !== expectedPlanDigest || previous.progressStale) throw new SafeToolError('ChangeSet changed. Read the current plan and progress before updating it.');
            const parts = splitDocument(previous.body);
            const next = this.checklist.update(parts.plan, parts.progress, previous.planDigest, updates);
            if (hashText(this.checklist.approvalContent(next.plan, next.progress)) !== previous.planDigest) throw new SafeToolError('Progress must not change approved plan content.');
            const text = serializeDocument(next.plan, parts.notes, next.progress);
            if (Buffer.byteLength(text) > 64000) throw new SafeToolError('ChangeSet exceeds 64,000 bytes. Shorten execution notes or progress evidence.');
            await writeProjectText(project, ['changesets'], this.name(name), text);
            return { path: previous.path, digest: hashText(text), planDigest: previous.planDigest, items: this.checklist.items(next.plan, next.progress) };
        });
    }

}

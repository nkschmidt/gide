import { ProjectDocumentProvider } from '../../project-documents';
import { ConversationBlock } from '../../../common/conversation-content';
import { ChangeSetStore } from './changesets';
import { ChecklistPresentation, MarkdownChecklistProgress } from './checklist-progress';
import { Action } from '../../../common/task-service';
import { checklistStatusLabels } from '../../../common/checklist';

export function changeSetResultContent(action: Action): ConversationBlock[] {
    if (action.state !== 'succeeded' || !action.result) return [];
    try {
        const document = JSON.parse(action.result);
        if (typeof document.path !== 'string' || !/^changesets\/[a-z0-9_][a-z0-9._-]{0,99}\.md$/i.test(document.path) || document.path.includes('..')) return [];
        const blocks: ConversationBlock[] = [{ kind: 'markdown', text: `[Open ChangeSet](${document.path})` }];
        if (Array.isArray(document.items) && document.items.length && document.items.length <= 1000 && document.items.every((item: Record<string, unknown>) => item && typeof item.id === 'string' && typeof item.text === 'string' && typeof item.evidence === 'string' && Object.prototype.hasOwnProperty.call(checklistStatusLabels, String(item.status)))) blocks.push({ kind: 'details', title: 'Checklist progress', blocks: [{ kind: 'checklist', items: document.items, stale: document.progressStale === true }] });
        if (typeof document.executionNotes === 'string' && document.executionNotes.trim()) blocks.push({ kind: 'details', title: 'Execution notes', blocks: [{ kind: 'markdown', text: document.executionNotes }] });
        return blocks;
    } catch { return []; }
}

export class ChangeSetPresentation implements ProjectDocumentProvider {
    readonly id = 'changesets';
    constructor(private readonly documents = new ChangeSetStore(), private readonly checklist: ChecklistPresentation = new MarkdownChecklistProgress()) {}
    supports(path: string): boolean { return /^changesets\/[a-z0-9_][a-z0-9._-]{0,99}\.md$/i.test(path) && !path.includes('..'); }
    async read(project: string, path: string) {
        if (!this.supports(path)) throw new Error('Choose a project ChangeSet.');
        const document = await this.documents.read(project, path.slice('changesets/'.length));
        const blocks: ConversationBlock[] = this.checklist.sections(document.plan, document.items).map(section => section.kind === 'checklist' ? { ...section, stale: document.progressStale } : section);
        if (document.executionNotes.trim()) blocks.push({ kind: 'details', title: 'Execution notes', blocks: [{ kind: 'markdown', text: document.executionNotes }] });
        return { path: document.path, title: 'ChangeSet · ' + path.slice('changesets/'.length), description: 'Progress assessments are recorded by the model.', revision: document.digest, blocks };
    }
}

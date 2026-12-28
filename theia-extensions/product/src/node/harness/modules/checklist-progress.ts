import MarkdownIt from '@theia/core/shared/markdown-it';
import { SafeToolError } from './file-tools';
import { ChecklistItem, ChecklistSection } from '../../../common/checklist';
export { ChecklistItem, ChecklistStatus } from '../../../common/checklist';

export interface ChecklistUpdate extends Pick<ChecklistItem, 'id' | 'status' | 'evidence'> { }
interface PositionedItem extends ChecklistItem { offset: number; mark: string; start: number; end: number; }
export interface ChecklistProgress { planDigest: string; baseline: string[]; updates: ChecklistUpdate[]; }
export interface ChecklistProgressCodec {
    items(plan: string, progress?: ChecklistProgress): ChecklistItem[];
    approvalContent(plan: string, progress?: ChecklistProgress): string;
    update(plan: string, progress: ChecklistProgress | undefined, digest: string, updates: unknown): { plan: string; progress: ChecklistProgress };
}
export interface ChecklistPresentation { sections(plan: string, items: readonly ChecklistItem[]): ChecklistSection[]; }

/** Markdown-specific progress projection. Workflow approval only sees the artifact's content digest. */
export class MarkdownChecklistProgress implements ChecklistProgressCodec, ChecklistPresentation {
    private readonly markdown = new MarkdownIt();
    private parse(plan: string): PositionedItem[] {
        const lines = plan.split('\n'); const starts: number[] = []; let offset = 0;
        for (const line of lines) { starts.push(offset); offset += line.length + 1; }
        const items: PositionedItem[] = []; const tokens = this.markdown.parse(plan, {});
        for (let i = 0; i < tokens.length; i++) {
            const item = tokens[i], paragraph = tokens[i + 1], inline = tokens[i + 2];
            if (item.type !== 'list_item_open' || paragraph?.type !== 'paragraph_open' || inline?.type !== 'inline' || !inline.map || !/^\[[ xX]\](?:\s|$)/.test(inline.content)) continue;
            const line = lines[inline.map[0]];
            // Locate only the structural first checkbox, never examples in code/escaped inline text.
            const match = /^(?:[ \t]|>|(?:[-+*]|\d+[.)])[ \t]+)*\[([ xX])\](?:[ \t\r]|$)/.exec(line);
            if (!match) continue;
            const markOffset = line.indexOf('[', match.index) + 1;
            items.push({ id: `item-${items.length + 1}`, text: inline.content.slice(3).trim(), status: match[1] === ' ' ? 'pending' : 'done', evidence: '', offset: starts[inline.map[0]] + markOffset, mark: match[1], start: starts[inline.map[0]], end: starts[inline.map[1]] ?? plan.length });
        }
        return items;
    }
    items(plan: string, progress?: ChecklistProgress): ChecklistItem[] {
        return this.parse(plan).map(({ offset, mark, start, end, ...item }) => {
            const recorded = progress?.updates.find(update => update.id === item.id);
            return recorded && (recorded.status === 'done') === (mark !== ' ') ? { ...item, ...recorded } : item;
        });
    }
    sections(plan: string, recorded: readonly ChecklistItem[]): ChecklistSection[] {
        const sections: ChecklistSection[] = []; let cursor = 0;
        for (const item of this.parse(plan)) {
            const text = plan.slice(cursor, item.start);
            if (text.trim()) sections.push({ kind: 'markdown', text });
            const { offset, mark, start, end, ...plain } = item;
            const current = recorded.find(value => value.id === item.id && value.text === item.text) || plain;
            const last = sections[sections.length - 1];
            if (last?.kind === 'checklist' && !text.trim()) last.items.push({ ...current });
            else sections.push({ kind: 'checklist', items: [{ ...current }] });
            cursor = item.end;
        }
        if (plan.slice(cursor).trim()) sections.push({ kind: 'markdown', text: plan.slice(cursor) });
        return sections;
    }
    approvalContent(plan: string, progress?: ChecklistProgress): string {
        if (!progress) return plan;
        const items = this.parse(plan);
        if (items.length !== progress.baseline.length) return plan;
        let content = plan;
        for (let i = items.length - 1; i >= 0; i--) content = content.slice(0, items[i].offset) + progress.baseline[i] + content.slice(items[i].offset + 1);
        return content;
    }
    update(plan: string, previous: ChecklistProgress | undefined, digest: string, value: unknown): { plan: string; progress: ChecklistProgress } {
        const items = this.parse(plan);
        if (!Array.isArray(value) || !value.length || value.length > 100) throw new SafeToolError('Provide between 1 and 100 checklist updates.');
        const seen = new Set<string>(); const updates: ChecklistUpdate[] = value.map(update => {
            if (!update || typeof update.id !== 'string' || seen.has(update.id) || !items.some(item => item.id === update.id) || !['pending', 'in_progress', 'implemented', 'done', 'blocked', 'deferred'].includes(update.status) || typeof update.evidence !== 'string' || update.evidence.length > 1000 || (update.status === 'done' && !update.evidence.trim()) || Object.keys(update).some(key => !['id', 'status', 'evidence'].includes(key))) throw new SafeToolError('Use unique existing item IDs, a checklist status and evidence (required for done, up to 1,000 characters).');
            seen.add(update.id); return { id: update.id, status: update.status, evidence: update.evidence };
        });
        const recorded = new Map((previous?.updates || []).map(update => [update.id, update]));
        for (const update of updates) recorded.set(update.id, update);
        let content = plan;
        for (const item of [...items].reverse()) {
            const update = recorded.get(item.id); if (!update) continue;
            content = content.slice(0, item.offset) + (update.status === 'done' ? 'x' : ' ') + content.slice(item.offset + 1);
        }
        return { plan: content, progress: { planDigest: digest, baseline: previous?.baseline || items.map(item => item.mark), updates: [...recorded.values()] } };
    }
}

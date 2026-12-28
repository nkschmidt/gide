import MarkdownIt from '@theia/core/shared/markdown-it';
import { chatLink } from '../../common/chat-markdown';
import { ConversationBlock, ConversationEntry } from '../../common/conversation-service';
import { checklistStatusLabels } from '../../common/checklist';
function checklistText(block: Extract<ConversationBlock, {kind:'checklist'}>): string {
    return (block.stale ? 'Saved progress needs reassessment for the current plan.\n\n' : '') + block.items.map(item => `${item.status === 'done' ? '☑' : '☐'} ${item.text}\n${checklistStatusLabels[item.status]}${item.evidence ? ' — ' + item.evidence : ''}`).join('\n\n');
}
const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const markdown = new MarkdownIt({ html: false, breaks: true, linkify: true });
markdown.validateLink = href => !!chatLink(href);
/** Telegram forbids pre/code inside expandable blockquotes. Preserve complete text without nesting them. */
function folded(text: string, title?: string): string[] {
    const heading = title ? '<b>' + escape([...title].slice(0,120).join('')) + '</b>\n' : '';
    const parts: string[] = []; let chunk = '';
    for (const point of text) {
        const safe = escape(point);
        if (chunk.length + safe.length > 2900) { parts.push(heading + '<blockquote expandable>' + chunk + '</blockquote>'); chunk = ''; }
        chunk += safe;
    }
    if (chunk) parts.push(heading + '<blockquote expandable>' + chunk + '</blockquote>');
    return parts;
}
function codeText(text: string, language?: string): string {
    if (language === 'json') { try { return JSON.stringify(JSON.parse(text), null, 2); } catch { /* Keep non-JSON output intact. */ } }
    return text;
}
function detailsText(blocks: ConversationBlock[]): string {
    return blocks.filter(block=>block.importance!=='diagnostic').map(block => block.kind === 'details' ? block.title + '\n' + detailsText(block.blocks) : block.kind === 'checklist' ? checklistText(block) : block.kind === 'code' ? codeText(block.text, block.language) : block.text).join('\n\n');
}
const longCode = (text: string) => text.length > 400 || text.split('\n').length > 6;
/** Each fragment is independently balanced; raw model HTML never becomes Telegram markup. */
function formatted(text: string, markdownInput: boolean, code = false): string[] {
    const parts: string[] = [], stack: { open: string; close: string }[] = [];
    const add = (value: string) => {
        for (let offset = 0; offset < value.length;) {
            let end = Math.min(value.length, offset + 400);
            if (end < value.length && /[\uD800-\uDBFF]/.test(value[end - 1])) end--;
            parts.push(stack.map(tag => tag.open).join('') + escape(value.slice(offset, end)) + [...stack].reverse().map(tag => tag.close).join(''));
            offset = end;
        }
    };
    if (!markdownInput) { if (code && longCode(text)) return folded(text); if (code) stack.push({ open: '<pre>', close: '</pre>' }); add(text); return parts; }
    const inline = (tokens: ReturnType<typeof markdown.parse>) => {
        for (const token of tokens) {
            const tags: Record<string, string> = { strong: 'b', em: 'i', s: 's' };
            const pair = /^(strong|em|s)_(open|close)$/.exec(token.type);
            if (pair) { if (pair[2] === 'open') stack.push({ open: '<' + tags[pair[1]] + '>', close: '</' + tags[pair[1]] + '>' }); else stack.pop(); }
            else if (token.type === 'link_open') {
                const href = token.attrGet('href') || '', target = chatLink(href);
                stack.push(target?.kind === 'external' && escape(target.href).length <= 1000 ? { open: '<a href="' + escape(target.href) + '">', close: '</a>' } : { open: '', close: '' });
            } else if (token.type === 'link_close') stack.pop();
            else if (token.type === 'code_inline') { stack.push({ open: '<code>', close: '</code>' }); add(token.content); stack.pop(); }
            else if (token.type === 'softbreak' || token.type === 'hardbreak') add('\n');
            else if (token.type === 'image' || token.type === 'text' || token.type === 'html_inline') add(token.content);
        }
    };
    for (const token of markdown.parse(text, {})) {
        if (token.type === 'inline') inline(token.children || []);
        else if (token.type === 'fence' || token.type === 'code_block') { const text = codeText(token.content,token.info.trim().split(/\s+/)[0]); if(longCode(text)) parts.push(...folded(text)); else {stack.push({ open: '<pre>', close: '</pre>' }); add(text); stack.pop();} }
        else if (token.type === 'heading_open') stack.push({ open: '<b>', close: '</b>' });
        else if (token.type === 'heading_close') { stack.pop(); add('\n'); }
        else if (token.type === 'list_item_open') add('• ');
        else if (token.type === 'paragraph_close' || token.type === 'list_item_close' || token.type === 'tr_close') add('\n');
        else if (token.type === 'th_close' || token.type === 'td_close') add(' | ');
        else if (token.type === 'hr') add('────────\n');
        else if (token.type === 'html_block') add(token.content);
    }
    return parts;
}
export function telegramEntry(entry: ConversationEntry): string[] {
    const parts = formatted(entry.title + (entry.target ? ' · ' + entry.target : '') + (entry.environment ? ' · ' + entry.environment : '') + (entry.status ? ' · ' + entry.status : '') + (entry.activity?'\n'+entry.activity.label:'') + '\n\n', false);
    const blocks = (values: ConversationBlock[]) => {
        for (const block of values) {
            if(block.importance==='diagnostic')continue;
            if (block.kind === 'details') parts.push(...folded(detailsText(block.blocks),block.title));
            else if (block.kind === 'checklist') parts.push(...folded(checklistText(block),'Checklist progress'));
            else parts.push(...formatted(block.kind === 'code' ? codeText(block.text,block.language) : block.text, block.kind === 'markdown', block.kind === 'code'));
            parts.push('\n\n');
        }
    };
    blocks(entry.blocks);
    const messages: string[] = [];
    for (const part of parts.filter(Boolean)) {
        const last = messages.length - 1;
        if (last >= 0 && messages[last].length + part.length <= 3800) messages[last] += part;
        else messages.push(part);
    }
    return messages.map(message => message.trim()).filter(Boolean);
}

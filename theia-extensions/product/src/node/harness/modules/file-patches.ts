import { SafeToolError } from '../core/tool-errors';

/** A pure text transformation. Repository scope, freshness, approvals and saving belong to the caller. */
export interface FilePatchApplier {
    apply(path: string, source: string | undefined, patch: unknown): string | null;
}
interface Line { text: string; eol: string; }
interface PatchLine { kind: string; text: string; terminated: boolean; }
const fail = (message: string): never => { throw new SafeToolError(`Invalid file patch: ${message} Nothing was written.`); };

/** Exact single-file unified diff, without fuzzy matching, subprocesses or filesystem access. */
export class UnifiedFilePatch implements FilePatchApplier {
    apply(path: string, source: string | undefined, patch: unknown): string | null {
        if (typeof patch !== 'string' || !patch || Buffer.byteLength(patch) > 131072 || patch.includes('\0')) return fail('Use a nonempty unified diff up to 128 KiB.');
        if (source !== undefined && (Buffer.byteLength(source) > 131072 || source.includes('\0'))) return fail('Source must be UTF-8 text up to 128 KiB.');
        const lines = patch.split('\n');
        if (lines[lines.length - 1] === '') lines.pop();
        // Accept LF or CRLF transport; original file endings are preserved separately.
        const syntax = (index: number) => lines[index]?.replace(/\r$/, '');
        let index = 0;
        if (syntax(index)?.startsWith('diff --git ')) {
            const plain = `diff --git a/${path} b/${path}`;
            const quoted = `diff --git ${JSON.stringify('a/' + path)} ${JSON.stringify('b/' + path)}`;
            if (syntax(index) !== plain && syntax(index) !== quoted) return fail('The diff target must equal the declared file path.');
            index++;
        }
        let mode: 'create' | 'delete' | undefined;
        if (syntax(index) === 'new file mode 100644') { mode = 'create'; index++; }
        else if (/^deleted file mode 100(?:644|755)$/.test(syntax(index) || '')) { mode = 'delete'; index++; }
        if (/^index [a-fA-F0-9]+\.\.[a-fA-F0-9]+(?: 100(?:644|755))?$/.test(syntax(index) || '')) index++;
        const header = (line: string | undefined, prefix: string, side: 'a' | 'b'): string | undefined => {
            if (!line?.startsWith(prefix)) return fail('Provide a matching --- / +++ header pair.');
            let name = line.slice(prefix.length).split('\t')[0];
            if (name.startsWith('"')) { try { name = JSON.parse(name); } catch { return fail('Use literal or JSON-quoted header paths.'); } }
            if (name === '/dev/null') return undefined;
            if (name !== path && name !== `${side}/${path}`) return fail('Header paths must equal the declared file path.');
            return path;
        };
        let oldPath: string | undefined = path, newPath: string | undefined = path;
        if (syntax(index)?.startsWith('--- ')) {
            oldPath = header(syntax(index++), '--- ', 'a'); newPath = header(syntax(index++), '+++ ', 'b');
        } else if (mode || source === undefined) return fail('Creation and deletion require explicit file headers.');
        if ((!oldPath && !newPath) || (source === undefined) !== (oldPath === undefined) || mode === 'create' && oldPath !== undefined || mode === 'delete' && newPath !== undefined) return fail('File headers do not match the current file operation.');

        const bom = source?.startsWith('\uFEFF') ? '\uFEFF' : '';
        const body = bom ? source!.slice(1) : source || '';
        const original: Line[] = [];
        const expression = /([^\n]*)(\n|$)/g;
        let match: RegExpExecArray | null;
        while ((match = expression.exec(body)) && match[0]) {
            const crlf = !!match[2] && match[1].endsWith('\r');
            original.push({ text: crlf ? match[1].slice(0, -1) : match[1], eol: match[2] ? crlf ? '\r\n' : '\n' : '' });
        }
        const preferredEol = original.find(line => line.eol)?.eol || '\n';
        const output: Line[] = []; let cursor = 0, hunks = 0;
        const integer = (value: string) => { const number = Number(value); if (!Number.isSafeInteger(number) || number < 0 || number > 131073) return fail('Hunk positions/counts are out of bounds.'); return number; };
        while (index < lines.length) {
            const hunk = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(?: .*)?$/.exec(syntax(index++) || '');
            if (!hunk || ++hunks > 2000) return fail('Expected ordered unified-diff hunks for one file.');
            const oldStart = integer(hunk[1]), oldCount = integer(hunk[2] ?? '1'), newStart = integer(hunk[3]), newCount = integer(hunk[4] ?? '1');
            if (oldCount && !oldStart || newCount && !newStart) return fail('Nonempty ranges use one-based line numbers.');
            const oldPosition = oldCount ? oldStart - 1 : oldStart, newPosition = newCount ? newStart - 1 : newStart;
            if (oldPosition < cursor || oldPosition > original.length || output.length + oldPosition - cursor !== newPosition) return fail('Hunk coordinates overlap or do not match the exact current positions.');
            for (; cursor < oldPosition; cursor++) output.push(original[cursor]);
            const edits: PatchLine[] = []; let removed = 0, added = 0;
            while (index < lines.length && !syntax(index)?.startsWith('@@ ')) {
                const line = syntax(index++)!;
                if (line === '\\ No newline at end of file') {
                    const previous = edits[edits.length - 1]; if (!previous || !previous.terminated) return fail('Misplaced no-newline marker.'); previous.terminated = false; continue;
                }
                const kind = line[0];
                if (![' ', '+', '-'].includes(kind)) return fail('Only context, removal and addition lines are allowed inside a hunk.');
                if (kind !== '+') removed++; if (kind !== '-') added++;
                if (removed > oldCount || added > newCount) return fail('Hunk line counts do not match its header.');
                edits.push({ kind, text: line.slice(1), terminated: true });
            }
            if (removed !== oldCount || added !== newCount || !edits.length || !edits.some(edit => edit.kind !== ' ')) return fail('Every hunk must contain a change and exact line counts.');
            const eol = original[cursor]?.eol || original[cursor - 1]?.eol || preferredEol;
            for (const edit of edits) {
                // A UTF-8 BOM is file metadata, retained even if omitted in the first hunk line.
                const text = bom && (edit.kind === '+' ? output.length : cursor) === 0 ? edit.text.replace(/^\uFEFF/, '') : edit.text;
                if (edit.kind !== '+') {
                    const current = original[cursor++];
                    if (!current || current.text !== text || !!current.eol !== edit.terminated) return fail('Context/removal lines do not match current text or its final newline.');
                    if (edit.kind === ' ') output.push(current);
                } else output.push({ text, eol: edit.terminated ? eol : '' });
            }
        }
        if (!hunks) return fail('At least one hunk is required.');
        for (; cursor < original.length; cursor++) output.push(original[cursor]);
        if (output.some((line, position) => !line.eol && position !== output.length - 1)) return fail('A no-newline marker is valid only at the end of the resulting file.');
        if (newPath === undefined) { if (output.length) return fail('Deletion must remove the complete file.'); return null; }
        const content = bom + output.map(line => line.text + line.eol).join('');
        if (Buffer.byteLength(content) > 131072) return fail('Result exceeds the 128 KiB file limit.');
        return content;
    }
}

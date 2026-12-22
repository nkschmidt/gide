import { SafeToolError } from './file-tools';
/** Offsets are UTF-8 bytes in the original file, including its BOM and CRLF bytes. */
export function findRanges(content: string, query: unknown, offset: unknown) {
    if (typeof query !== 'string' || !query || Buffer.byteLength(query) > 4000 || query.includes('\0') || !Number.isSafeInteger(offset) || Number(offset) < 0) throw new SafeToolError('Use a nonempty literal query up to 4,000 bytes and a nonnegative match offset.');
    const bytes = Buffer.from(content); const needle = Buffer.from(query); const matches: { startByte: number; endByte: number; line: number }[] = [];
    let position = 0; let index = 0; let nextOffset: number | null = null;
    while ((position = bytes.indexOf(needle, position)) >= 0) {
        if (index >= Number(offset)) {
            if (matches.length === 100) { nextOffset = index; break; }
            matches.push({ startByte: position, endByte: position + needle.length, line: bytes.subarray(0, position).toString('utf8').split('\n').length });
        }
        index++; position += needle.length;
    }
    return { query, matches, nextOffset, offsetUnit: 'utf8-bytes', matching: 'literal-case-sensitive-non-overlapping' };
}
export function replaceRanges(content: string, value: unknown): { content: string; changedOccurrences: number } {
    if (!Array.isArray(value) || !value.length || value.length > 20 || Buffer.byteLength(JSON.stringify(value)) > 64000) throw new SafeToolError('Provide 1–20 range replacements within 64,000 bytes.');
    const source = Buffer.from(content); let end = 0; const chunks: Buffer[] = [];
    for (const edit of value) {
        if (!edit || Object.keys(edit).sort().join(',') !== 'endByte,expectedText,newText,startByte' || !Number.isSafeInteger(edit.startByte) || !Number.isSafeInteger(edit.endByte) || edit.startByte < end || edit.endByte < edit.startByte || edit.endByte > source.length || typeof edit.expectedText !== 'string' || typeof edit.newText !== 'string' || edit.newText.includes('\0') || edit.expectedText === edit.newText) throw new SafeToolError('Ranges must be sorted, disjoint, valid byte offsets in the original file, with exact expectedText and different newText.');
        const boundary = (index: number) => index === source.length || (source[index] & 0xc0) !== 0x80;
        if (!boundary(edit.startByte) || !boundary(edit.endByte) || !source.subarray(edit.startByte, edit.endByte).equals(Buffer.from(edit.expectedText))) throw new SafeToolError('Range does not match current UTF-8 text or splits a character. Search the file again. Nothing was written.');
        chunks.push(source.subarray(end, edit.startByte), Buffer.from(edit.newText)); end = edit.endByte;
    }
    chunks.push(source.subarray(end)); const result = Buffer.concat(chunks);
    if (result.length > 131072) throw new SafeToolError('Range replacement exceeds the 128 KiB file limit. Nothing was written.');
    return { content: result.toString('utf8'), changedOccurrences: value.length };
}

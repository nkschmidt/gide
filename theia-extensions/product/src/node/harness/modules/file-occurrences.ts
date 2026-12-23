import { ToolContext, ToolRegistry } from '../core/contracts';
import { scopeAccess } from '../core/tool-access';
import { resolveRepositoryTarget } from './repository-tools';
import { repositoryFilePath } from './changesets';
import { fileState } from './repository-file-state';
import { findRanges } from './file-ranges';
import { SafeToolError } from './file-tools';
export function registerFileOccurrences(registry: ToolRegistry): void {
    const source = async (args: Record<string, unknown>, context: ToolContext) => {
        if (Object.keys(args).sort().join(',') !== 'offset,path,query,repository') throw new SafeToolError('Pass repository, path, query and match offset only.');
        const path = repositoryFilePath(args.path); const target = await resolveRepositoryTarget({ repository: args.repository, path: '.', offset: 0 }, context);
        const file = await fileState(target.root, path); if (file.content === undefined || !file.digest) throw new SafeToolError('File not found.');
        return { repository: target.id, path, digest: file.digest, ...findRanges(file.content, args.query, args.offset) };
    };
    registry.register({ concurrency: 'parallel-read', access: scopeAccess({ read: 'allow' }, undefined, ['read']), definition: { name: 'file_find', description: 'Find exact literal occurrences in ONE registered repository file without returning its full content. Returns SHA-256 digest and up to 100 matches with startByte/endByte (UTF-8 byte offsets, including BOM/CRLF) and line. Pass the digest, byte ranges and match text to files.replace_range for a small guarded edit. Exact case-sensitive non-overlapping matching. offset is a match index for pagination. Regular non-linked UTF-8 files up to 128 KiB only.', parameters: { type: 'object', properties: { repository: { type: 'string' }, path: { type: 'string' }, query: { type: 'string' }, offset: { type: 'integer', minimum: 0 } }, required: ['repository', 'path', 'query', 'offset'], additionalProperties: false } }, prepare: async (args, context) => { await source(args, context); return { scope: 'read' }; }, execute: async (args, _prepared, context) => JSON.stringify(await source(args, context)) });
}

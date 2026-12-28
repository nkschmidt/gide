import { changeSetResultContent } from './changeset-presentation';
import { DevelopmentWorkflowAccess } from './development-workflow-feature';
import { ChangeSetStore } from './changesets';
import { replaceRanges } from './file-ranges';
import { FilePatchApplier, UnifiedFilePatch } from './file-patches';
import { WorkflowOperation } from '../../../common/workflow-run';
import { resourceAccess, scopeAccess } from '../core/tool-access';
import { realpath, rename, unlink, writeFile } from 'fs/promises';
import { assertRemovableProjectPath } from '../storage/project-protection';
import { dirname, resolve } from 'path';
import { randomUUID } from 'crypto';
import { ToolContext, ToolDefinition, ToolRegistry } from '../core/contracts';
import { WorkflowOperationAccess } from '../core/workflow-features';
import { SafeToolError, within } from './file-tools';
import { hashText, repositoryFilePath } from './changesets';
import { gitRoot, repositoryMutation } from './git-tools';
import { resolveRepositoryTarget } from './repository-tools';

import { replaceText } from './text-replacements';
import { fileState } from './repository-file-state';

export function registerWriteTools(tools: ToolRegistry, workflow: WorkflowOperationAccess, patches: FilePatchApplier = new UnifiedFilePatch()): void {
    const documents=new ChangeSetStore(); const access = new DevelopmentWorkflowAccess(workflow);
    const add = (definition: ToolDefinition, prepare: (args: Record<string, unknown>, context: ToolContext) => Promise<Record<string, unknown>>, execute: (args: Record<string, unknown>, prepared: Record<string, unknown>, context: ToolContext) => Promise<string>, operation?: WorkflowOperation) => tools.register({ results: ['changeset_read','changeset_progress'].includes(definition.name)?{conversation:changeSetResultContent}:definition.name==='repository_edit'?{project:action=>{const {content,patch,...args}=action.args;return {args:{...args,edit:typeof patch==='string'?'patch':content===null?'delete':'write',bytes:typeof patch==='string'?Buffer.byteLength(patch):typeof content==='string'?Buffer.byteLength(content):0}};}}:definition.name==='repository_replace'?{project:action=>{const {replacements,...args}=action.args;return {args:{...args,replacementCount:Array.isArray(replacements)?replacements.length:0}};}}:undefined, workflowOperations: operation ? [operation] : [], access: resourceAccess(scopeAccess({ [['repository_edit', 'repository_replace', 'repository_replace_range'].includes(definition.name) ? 'workflow-edit' : ['changeset_list', 'changeset_read'].includes(definition.name) ? 'changeset-read' : 'workflow-changeset']: 'allow' }, undefined, ['changeset_list', 'changeset_read'].includes(definition.name) ? ['read'] : ['write']), args => [{ type: ['repository_edit', 'repository_replace', 'repository_replace_range'].includes(definition.name) ? 'repository-source' : 'project-artifact', id: String(args.repository || args.name || 'changesets'), change: ['changeset_list', 'changeset_read'].includes(definition.name) ? 'read' : 'update' }]), definition, available: context => context.purpose !== 'repository-analysis', prepare, execute });
    const definition = (name: string, description: string, properties: Record<string, unknown>): ToolDefinition => ({ name, description, parameters: { type: 'object', properties, required: Object.keys(properties), additionalProperties: false } });
    add(definition('changeset_list', 'List saved Markdown ChangeSets in this project. No recursive search or external paths.', {}), async () => ({ scope: 'changeset-read' }), async (_args, _prepared, context) => JSON.stringify({ files: await documents.list(context.projectPath) }));
    add({ name: 'changeset_read', description: 'Read a saved ChangeSet. Default view plan returns plan, scope and digests and checklist items/status/evidence without execution notes. Use notes, metadata or all when needed. Full digest supports safe updates; planDigest identifies the approved plan.', parameters: { type: 'object', properties: { name: { type: 'string' }, view: { type: 'string', enum: ['plan', 'notes', 'metadata', 'all'] } }, required: ['name'], additionalProperties: false } }, async args => { documents.name(args.name); if (args.view !== undefined && !['plan', 'notes', 'metadata', 'all'].includes(String(args.view))) throw new SafeToolError('Choose a ChangeSet view.'); return { scope: 'changeset-read' }; }, async (args, _prepared, context) => {
        const { body, plan, executionNotes, ...metadata } = await documents.read(context.projectPath, args.name);
        const view = args.view || 'plan'; if (!['plan', 'notes', 'metadata', 'all'].includes(String(view))) throw new SafeToolError('Choose a ChangeSet view.');
        return JSON.stringify({ ...metadata, ...(view === 'plan' || view === 'all' ? { plan } : {}), ...(view === 'notes' || view === 'all' ? { executionNotes } : {}) });
    });
    add(definition('changeset_write', 'Create/update a Markdown plan only inside changesets/. Requires an active ready changeset-write step. Scope lists registered repository IDs and exact files that may later be edited. expectedDigest is null for creation, otherwise the digest from changeset_read. Plan edits invalidate prior plan approval. Use changeset_notes for execution history.', { name: { type: 'string' }, body: { type: 'string' }, scope: { type: 'array', items: { type: 'object', properties: { repository: { type: 'string' }, paths: { type: 'array', items: { type: 'string' } }, baseBranch: { type: 'string', description: 'Agreed base branch, or empty string to use detected default.' } }, required: ['repository', 'paths', 'baseBranch'], additionalProperties: false } }, expectedDigest: { type: ['string', 'null'] } }), async (args, context) => { await access.authorize(context, 'changeset-write'); const scope = documents.scope(args.scope); for (const target of scope) await resolveRepositoryTarget({ repository: target.repository, path: '.', offset: 0 }, context); documents.name(args.name); return { scope: 'workflow-changeset' }; }, async (args, _prepared, context) => { await access.authorize(context, 'changeset-write'); for (const target of documents.scope(args.scope)) await resolveRepositoryTarget({ repository: target.repository, path: '.', offset: 0 }, context); return JSON.stringify(await documents.write(context.projectPath, args.name, args.body, args.scope, args.expectedDigest)); }, 'changeset-write');
    const approvedPlanPermission = async (args: Record<string, unknown>, context: ToolContext) => {
        const task = context.taskId && workflow.store.task(context.taskId); const run = task && task.workflow;
        if (!run || run.phase !== 'active' || !run.ready) throw new SafeToolError('Progress and execution notes require an active ready step.');
        const doc = await documents.read(context.projectPath, args.name);
        if (!run.results.some(result => result.approvedAt && result.artifacts.some(artifact => artifact.path === doc.path && artifact.digest === doc.planDigest))) throw new SafeToolError('Progress and execution notes require an approved, unchanged ChangeSet plan.');
    };
    add(definition('changeset_notes', 'Replace final execution/verification notes in an approved ChangeSet without changing its approved plan or file scope. Read the current digest first. Notes are task history, never architecture memory.', { name: { type: 'string' }, notes: { type: 'string' }, expectedDigest: { type: 'string' } }), async (args, context) => { await approvedPlanPermission(args, context); return { scope: 'workflow-changeset' }; }, async (args, _prepared, context) => { await approvedPlanPermission(args, context); return JSON.stringify(await documents.notes(context.projectPath, args.name, args.notes, args.expectedDigest)); });
    add(definition('changeset_progress', 'Update existing checklist items in one batch without changing approved plan content or invalidating its approval. Read item IDs, digest and planDigest first. The model decides status from the item\'s own completion condition and actual evidence; implemented is not automatically done. Reopen affected items on rework. Text, scope or acceptance changes require a plan revision and approval. Evidence is an explanation, not permission.', {
        name: { type: 'string' }, expectedDigest: { type: 'string' }, expectedPlanDigest: { type: 'string' },
        updates: { type: 'array', minItems: 1, maxItems: 100, items: { type: 'object', properties: { id: { type: 'string' }, status: { type: 'string', enum: ['pending', 'in_progress', 'implemented', 'done', 'blocked', 'deferred'] }, evidence: { type: 'string', maxLength: 1000, description: 'Actual source/check evidence or blocker. Required for done; do not claim unperformed checks.' } }, required: ['id', 'status', 'evidence'], additionalProperties: false } }
    }), async (args, context) => { await approvedPlanPermission(args, context); return { scope: 'workflow-changeset' }; }, async (args, _prepared, context) => { await approvedPlanPermission(args, context); return JSON.stringify(await documents.progress(context.projectPath, args.name, args.updates, args.expectedDigest, args.expectedPlanDigest)); });
    const inspect = async (args: Record<string, unknown>, context: ToolContext) => {
        const path = repositoryFilePath(args.path); await access.authorize(context, 'repository-edit', String(args.repository), path);
        const keys = Object.keys(args).sort().join(',');
        if (keys !== 'content,expectedDigest,path,repository' && keys !== 'expectedDigest,patch,path,repository') throw new SafeToolError('Provide exactly one of content or patch, with repository, path and expectedDigest.');
        const patchMode = Object.prototype.hasOwnProperty.call(args, 'patch');
        if ((args.expectedDigest !== null && (typeof args.expectedDigest !== 'string' || !/^[a-f0-9]{64}$/.test(args.expectedDigest))) || (!patchMode && args.content !== null && (typeof args.content !== 'string' || Buffer.byteLength(args.content) > 131072 || args.content.includes('\0')))) throw new SafeToolError('Pass UTF-8 content (or null to delete) and the exact current SHA-256 digest (or null to create).');
        const root = await gitRoot(args.repository, context);
        const file = await fileState(root, path);
        if (file.digest !== args.expectedDigest) throw new SafeToolError('Source content changed or the delete target is missing. Read it again and rebase the proposed edit.');
        const content = patchMode ? patches.apply(path, file.content, args.patch) : args.content as string | null;
        if (content === null) {
            if (file.digest === null) throw new SafeToolError('The delete target is missing.');
            await assertRemovableProjectPath(resolve(root, path));
        }
        return { root, path, file, content };
    };
    const prepareEdit = async (args: Record<string, unknown>, context: ToolContext) => { const item = await inspect(args, context); return { scope: 'workflow-edit', root: item.root, path: item.path, digest: item.file.digest, contentDigest: item.content === null ? null : hashText(item.content) }; };
    const executeEdit = async (args: Record<string, unknown>, prepared: Record<string, unknown>, context: ToolContext) => repositoryMutation(args.repository, context, async () => {
        const item = await inspect(args, context);
        if (item.root !== prepared.root || item.path !== prepared.path || item.file.digest !== prepared.digest || (item.content === null ? null : hashText(item.content)) !== prepared.contentDigest) throw new SafeToolError('The prepared edit changed. Request a fresh edit.');
        const file = await fileState(item.root, item.path, true); const destination = resolve(item.root, item.path);
        if (file.digest !== args.expectedDigest || !within(item.root, await realpath(dirname(destination)))) throw new SafeToolError('File changed before the edit.');
        context.signal.throwIfAborted();
        if (item.content === null) { if (await gitRoot(args.repository, context) !== item.root || (await fileState(item.root, item.path)).digest !== args.expectedDigest) throw new SafeToolError('Delete target or registration changed.'); await unlink(destination); }
        else {
            const temporary = resolve(dirname(destination), `.governed-${randomUUID()}.tmp`);
            try {
                await writeFile(temporary, item.content, { flag: 'wx', mode: file.mode });
                const final = await fileState(item.root, item.path);
                if (final.digest !== args.expectedDigest || final.parentIdentity !== file.parentIdentity || await gitRoot(args.repository, context) !== item.root) throw new SafeToolError('Repository or source changed immediately before saving.');
                context.signal.throwIfAborted(); await rename(temporary, destination);
            } finally { await unlink(temporary).catch(() => undefined); }
        }
        const digest = item.content === null ? null : hashText(item.content);
        return JSON.stringify({ repository: args.repository, path: item.path, deleted: item.content === null, digest });
    });
    add({ name: 'repository_edit', description: 'Atomically edit ONE UTF-8 repository file. Provide exactly one of content (full text; null deletes) or patch (single-file unified diff, exact hunks; optional matching ---/+++ headers, /dev/null for creation/deletion). expectedDigest is the current SHA-256, null only for creation. Patches use no fuzzy matching or shell; preserve BOM and untouched line endings, use local line endings for additions. No binary, rename or mode changes. Prefer patch for focused edits to avoid sending the entire file. Same approved ChangeSet, ready write step, path guards, policies and atomic save for both forms.', parameters: {
        type: 'object', properties: { repository: { type: 'string' }, path: { type: 'string' }, expectedDigest: { type: ['string', 'null'] }, content: { type: ['string', 'null'], description: 'Full new text, or null to delete. Omit when using patch.' }, patch: { type: 'string', minLength: 1, maxLength: 131072, description: 'Unified diff for this path only. Omit content. Include exact line counts, context and no-newline markers where needed.' } }, required: ['repository', 'path', 'expectedDigest'], additionalProperties: false
    } }, prepareEdit, executeEdit, 'repository-edit');
    const expand = async (args: Record<string, unknown>, context: ToolContext) => {
        if (Object.keys(args).sort().join(',') !== 'path,replacements,repository') throw new SafeToolError('Pass repository, path and replacements only.');
        const path = repositoryFilePath(args.path); await access.authorize(context, 'repository-edit', String(args.repository), path);
        const root = await gitRoot(args.repository, context); const source = await fileState(root, path);
        if (source.digest === null || source.content === undefined) throw new SafeToolError('Target file does not exist. Use files.edit to create files.');
        const replacement = replaceText(source.content, args.replacements);
        return { args: { repository: args.repository, path, expectedDigest: source.digest, content: replacement.content }, changedOccurrences: replacement.changedOccurrences };
    };
    add(definition('repository_replace', 'Apply precise literal text substitutions inside ONE existing UTF-8 file, without sending its whole content through model context. Cross-platform sed-style replacement: oldText/newText are literal, with no regex, shell, scripts or escape expansion. Send 1–20 sequential replacements, each with the exact expectedMatches (normally 1). A missing/ambiguous match, concurrent source change or any later replacement failure writes nothing. Preserves untouched bytes, line endings and UTF-8 BOM. Reuses files.edit authorization: approved ChangeSet path, ready repository-edit step, per-file content checks and atomic save. Up to 128 KiB per source/result file. Prefer this for focused changes; files.edit also supports unified-diff patches, file creation/deletion and full content replacement.', {
        repository: { type: 'string' }, path: { type: 'string' }, replacements: { type: 'array', minItems: 1, maxItems: 20, items: { type: 'object', properties: { oldText: { type: 'string', minLength: 1 }, newText: { type: 'string' }, expectedMatches: { type: 'integer', minimum: 1, maximum: 1000 } }, required: ['oldText', 'newText', 'expectedMatches'], additionalProperties: false } }
    }), async (args, context) => prepareEdit((await expand(args, context)).args, context), async (args, prepared, context) => {
        const replacement = await expand(args, context);
        const result = JSON.parse(await executeEdit(replacement.args, prepared, context));
        return JSON.stringify({ ...result, changedOccurrences: replacement.changedOccurrences });
    }, 'repository-edit');
    const expandRange = async (args: Record<string, unknown>, context: ToolContext) => {
        if (Object.keys(args).sort().join(',') !== 'edits,expectedDigest,path,repository' || typeof args.expectedDigest !== 'string' || !/^[a-f0-9]{64}$/.test(args.expectedDigest)) throw new SafeToolError('Provide repository, path, expectedDigest from files.find and edits.');
        const path = repositoryFilePath(args.path); await access.authorize(context, 'repository-edit', String(args.repository), path);
        const root = await gitRoot(args.repository, context); const file = await fileState(root, path);
        if (file.content === undefined || file.digest !== args.expectedDigest) throw new SafeToolError('File changed since the range search. Search again before editing.');
        const result = replaceRanges(file.content, args.edits);
        return { args: { repository: args.repository, path, expectedDigest: file.digest, content: result.content }, changedOccurrences: result.changedOccurrences };
    };
    add(definition('repository_replace_range', 'Replace byte ranges returned by files.find without sending or rewriting the full file through model context. expectedDigest must match the complete current file. edits use sorted, disjoint startByte/endByte offsets in the ORIGINAL UTF-8 file, exact expectedText and newText; endByte is exclusive. No character splitting or stale offsets. Reuses all files.edit permissions, approved ChangeSet scope, per-file content checks, path checks and atomic save. Entire batch succeeds or writes nothing.', {
        repository: { type: 'string' }, path: { type: 'string' }, expectedDigest: { type: 'string' }, edits: { type: 'array', minItems: 1, maxItems: 20, items: { type: 'object', properties: { startByte: { type: 'integer', minimum: 0 }, endByte: { type: 'integer', minimum: 0 }, expectedText: { type: 'string' }, newText: { type: 'string' } }, required: ['startByte', 'endByte', 'expectedText', 'newText'], additionalProperties: false } }
    }), async (args, context) => prepareEdit((await expandRange(args, context)).args, context), async (args, prepared, context) => {
        const edit = await expandRange(args, context); return JSON.stringify({ ...JSON.parse(await executeEdit(edit.args, prepared, context)), changedOccurrences: edit.changedOccurrences });
    }, 'repository-edit');

}


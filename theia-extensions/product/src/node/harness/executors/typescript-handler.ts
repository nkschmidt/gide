import { createHash } from 'crypto';
import { mkdir } from 'fs/promises';
import { join } from 'path';
import * as ts from 'typescript';
import Ajv, { ValidateFunction } from 'ajv';
import { ProjectTool, ToolPlan } from '../../../common/project-tool-service';
import { ExecutionAdapter, ExecutionObserver, ExecutionResult } from '../core/execution';
import { ToolContext } from '../core/contracts';
import { SafeToolError } from '../modules/file-tools';
import { nativeExecutable, runNative } from '../modules/native-process';
import { resolveRepositoryTarget } from '../modules/repository-tools';
import { sourceIdentity } from '../modules/git-snapshot';
import { readProjectText, writeProjectText } from '../storage/project-files';

interface Configuration { source: string; inputSchema: Record<string, unknown>; timeoutSeconds: number; outputLimit: number; }
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
// Fixed bootstrap. Proposed code is compiled as data in the host and evaluated ONLY in this child.
const bootstrap = `
let text = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => { text += chunk; if (text.length > 200000) process.exit(1); });
process.stdin.on('end', async () => {
    try {
        const payload = JSON.parse(text);
        const entry = { exports: {} };
        const builtin = id => { if (!id.startsWith('node:')) throw new Error('Use node: built-in imports. External packages are not installed.'); return require(id); };
        new Function('require', 'module', 'exports', payload.code)(builtin, entry, entry.exports);
        if (typeof entry.exports.default !== 'function') throw new Error('Export a default handler function.');
        const result = await entry.exports.default(payload.input, Object.freeze({ repository: Object.freeze(payload.repository) }));
        if (result === undefined) throw new Error('Handler must return a JSON-serializable result.');
        process.stdout.write(JSON.stringify(result) + '\\n');
    } catch (error) { console.error(error instanceof Error ? error.message : 'Handler failed.'); process.exitCode = 1; }
});`;

/** Executable project code, not an OS sandbox. Installation consent and run policy are separate. */
export class TypeScriptHandlerExecutor implements ExecutionAdapter {
    readonly id = 'typescript-handler';
    readonly label = 'TypeScript handler';
    readonly configurationSchema = {
        type: 'object', additionalProperties: false,
        properties: {
            source: { type: 'string', description: 'TypeScript source, up to 24,000 UTF-8 bytes. Export default async function(input, context). context.repository contains id and root. Imports: node: built-ins only. Return JSON-serializable data. Runs with user permissions in a separate Node process.' },
            inputSchema: { type: 'object', description: 'JSON Schema for the input object. No remote references or external dependencies.' },
            timeoutSeconds: { type: 'integer', minimum: 1, maximum: 1800 },
            outputLimit: { type: 'integer', minimum: 1024, maximum: 262144 }
        }, required: ['source', 'inputSchema', 'timeoutSeconds', 'outputLimit']
    };
    private readonly compiled = new Map<string, { code: string; input: ValidateFunction }>();
    constructor(private readonly home: string) { }
    private compile(c: Configuration) {
        const key = digest(c); const cached = this.compiled.get(key); if (cached) return cached;
        let input: ValidateFunction;
        try {
            // Each schema gets its own registry: no cross-tool references or schema pollution.
            const ajv = new Ajv({ strict: true, allErrors: false, validateFormats: false });
            input = ajv.compile(c.inputSchema);
        } catch { throw new SafeToolError('Provide a valid self-contained input JSON Schema. External references are unavailable.'); }
        const result = ts.transpileModule(c.source, { fileName: 'handler.ts', reportDiagnostics: true, compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true, isolatedModules: true } });
        const errors = result.diagnostics?.filter(item => item.category === ts.DiagnosticCategory.Error) || [];
        if (errors.length) throw new SafeToolError(`TypeScript syntax: ${ts.flattenDiagnosticMessageText(errors[0].messageText, ' ').slice(0, 400)}`);
        const value = { code: result.outputText, input }; if (this.compiled.size >= 64) this.compiled.delete(this.compiled.keys().next().value!); this.compiled.set(key, value); return value;
    }
    validate(value: unknown): Record<string, unknown> {
        const c = value as Configuration;
        if (!c || Object.keys(c).sort().join(',') !== 'inputSchema,outputLimit,source,timeoutSeconds' || typeof c.source !== 'string' || !c.source.trim() || Buffer.byteLength(c.source) > 24000 || !c.inputSchema || c.inputSchema.type !== 'object' || Buffer.byteLength(JSON.stringify(c.inputSchema)) > 8000 || !Number.isInteger(c.timeoutSeconds) || c.timeoutSeconds < 1 || c.timeoutSeconds > 1800 || !Number.isInteger(c.outputLimit) || c.outputLimit < 1024 || c.outputLimit > 262144) throw new SafeToolError('TypeScript handler requires source (up to 24,000 bytes), an object inputSchema, timeoutSeconds (1–1800) and outputLimit (1024–262144).');
        this.compile(c); return { source: c.source, inputSchema: c.inputSchema, timeoutSeconds: c.timeoutSeconds, outputLimit: c.outputLimit };
    }
    async validateProject(tool: ProjectTool): Promise<void> { this.validate(tool.implementation.configuration); }
    inputSchemaFor(tool: ProjectTool): Record<string, unknown> {
        return { type: 'object', properties: { repository: { type: 'string', description: 'Connected repository ID.' }, input: tool.implementation.configuration.inputSchema }, required: ['repository', 'input'], additionalProperties: false };
    }
    private consent(tool: ProjectTool) { return { parts: ['approvals'], name: `${digest({ id: tool.id, configuration: tool.implementation.configuration })}.json` }; }
    async importInstallationConsent(previous: ProjectTool, next: ProjectTool, context: ToolContext): Promise<void> {
        if (JSON.stringify(previous.implementation.configuration) !== JSON.stringify(next.implementation.configuration)) return;
        const name = this.consent(previous).name;
        const approved = await readProjectText(this.home, ['approvals', digest(context.projectPath)], name) === '{"approved":true}\n' || await readProjectText(this.home, ['approvals'], name) === '{"approved":true}\n';
        if (approved) { const consent = this.consent(next); await writeProjectText(this.home, consent.parts, consent.name, '{"approved":true}\n'); }
    }
    async approveInstallation(tool: ProjectTool, context: ToolContext): Promise<void> {
        context.signal.throwIfAborted(); await this.validateProject(tool); await mkdir(this.home, { recursive: true, mode: 0o700 });
        const consent = this.consent(tool); await writeProjectText(this.home, consent.parts, consent.name, '{"approved":true}\n');
    }
    private environment(): NodeJS.ProcessEnv {
        return { ...Object.fromEntries(['PATH', 'LANG', 'LC_ALL', 'TMPDIR', 'TMP', 'TEMP', ...(process.platform === 'win32' ? ['SystemRoot', 'WINDIR', 'PATHEXT'] : [])].filter(key => process.env[key] !== undefined).map(key => [key, process.env[key]])), HOME: this.home, USERPROFILE: this.home, XDG_CACHE_HOME: join(this.home, '.cache'), ELECTRON_RUN_AS_NODE: '1' };
    }
    async prepare(tool: ProjectTool, context: ToolContext, inputs: Record<string, unknown> = {}) {
        const c = this.validate(tool.implementation.configuration) as unknown as Configuration;
        const consent = this.consent(tool);
        if (await readProjectText(this.home, consent.parts, consent.name) !== '{"approved":true}\n') throw new SafeToolError('TypeScript code or input schema has not been approved in this IDE. Review and save its definition in Tools before running it.');
        if (Object.keys(inputs).sort().join(',') !== 'input,repository' || typeof inputs.repository !== 'string' || Buffer.byteLength(JSON.stringify(inputs)) > 16000 || !this.compile(c).input(inputs.input)) throw new SafeToolError('Choose a connected repository and provide input matching this handler’s declared JSON Schema (up to 16,000 bytes).');
        const target = await resolveRepositoryTarget({ repository: inputs.repository, path: '.', offset: 0 }, context);
        const executable = await nativeExecutable(process.execPath);
        return { binding: { repository: target.id, root: target.root, cwd: target.directory, executable: executable.path, executableDigest: executable.digest, source: await sourceIdentity(target.id, context), handlerDigest: digest(c), environmentDigest: digest(this.environment()) }, review: { fields: [
            { label: 'Executor', value: 'TypeScript handler · separate Node process' }, { label: 'Repository', value: target.id }, { label: 'Code revision', value: digest(c) }, { label: 'Input', value: JSON.stringify(inputs.input) }, { label: 'Limits', value: `${c.timeoutSeconds}s · ${c.outputLimit} bytes` }
        ], warning: 'Executes the approved TypeScript code with your account’s filesystem and network permissions. The selected repository is its working folder, not an OS isolation boundary. Uses an application-specific home/cache; normal credentials are not inherited automatically. Output is not filtered for secrets.' } };
    }
    resourceKey(plan: ToolPlan): string { return String(plan.binding.root); }
    outputLimit(plan: ToolPlan): number { return Number(plan.tool.implementation.configuration.outputLimit); }
    async execute(plan: ToolPlan, context: ToolContext, observer: ExecutionObserver): Promise<ExecutionResult> {
        const c = this.validate(plan.tool.implementation.configuration) as unknown as Configuration;
        const result = await runNative({ program: String(plan.binding.executable), arguments: ['--max-old-space-size=128', '-e', bootstrap], input: JSON.stringify({ code: this.compile(c).code, input: plan.inputs?.input, repository: { id: plan.binding.repository, root: plan.binding.root } }), cwd: String(plan.binding.cwd), environment: this.environment(), timeoutMs: c.timeoutSeconds * 1000, outputLimit: c.outputLimit, onOutput: observer.output, onStopping: observer.stopping }, context.signal);
        const { output, truncated, ...metadata } = result;
        try { const sourceAfter = await sourceIdentity(String(plan.binding.repository), { ...context, signal: AbortSignal.timeout(30000) }); return { ...metadata, sourceAfter, sourceChanged: plan.binding.source !== sourceAfter }; }
        catch { return { ...metadata, sourceChanged: true, error: 'Source identity could not be verified after execution.' }; }
    }
}

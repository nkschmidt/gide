import { withLocalOutputReview } from './execution-context';
import { createHash } from 'crypto';
import { ToolContext, ToolExecutor } from './contracts';
import { ToolAccess, PolicyVerdict, defaultToolAccess } from './tool-access';
import { SafeToolError } from './tool-errors';

export interface ToolMiddlewareBinding { id: string; configuration: Record<string, unknown>; }
export interface ToolMiddlewareResult { value: string; execution?: { state: 'passed' | 'failed' | 'cancelled' | 'timed_out'; exitCode?: number | null; signal?: string | null }; }
export interface ToolMiddleware {
    readonly id: string;
    readonly version: string;
    readonly requiresApproval?: boolean;
    readonly protectsOutput?: boolean;
    readonly reviewsOutputLocally?: boolean;
    validate(configuration: Record<string, unknown>): void;
    access?(access: ToolAccess, configuration: Record<string, unknown>): ToolAccess;
    prepareReview?(args: Record<string, unknown>, prepared: Readonly<Record<string, unknown>>, review: Record<string, unknown>, context: ToolContext, configuration: Record<string, unknown>): Promise<void>;
    review?(review: Record<string, unknown>, policy: PolicyVerdict, configuration: Record<string, unknown>): void;
    beforeExecute?(context: ToolContext, configuration: Record<string, unknown>): Promise<void>;
    result?(result: string, context: ToolContext, configuration: Record<string, unknown>): Promise<string | ToolMiddlewareResult>;
}
export class ToolMiddlewareRegistry {
    private readonly entries = new Map<string, ToolMiddleware>();
    register(middleware: ToolMiddleware): void {
        if (!/^[a-z][a-z0-9-]{0,63}$/.test(middleware.id) || !/^\d+\.\d+\.\d+$/.test(middleware.version) || this.entries.has(middleware.id)) throw new Error('Invalid or duplicate tool middleware.');
        this.entries.set(middleware.id, middleware);
    }
    resolve(executor: ToolExecutor): { middleware: ToolMiddleware; configuration: Record<string, unknown> }[] {
        if ((executor.middleware?.length || 0) > 10 || new Set(executor.middleware?.map(item => item.id)).size !== (executor.middleware?.length || 0)) throw new SafeToolError('Invalid tool middleware pipeline.');
        return (executor.middleware || []).map(binding => { const middleware = this.entries.get(binding.id); if (!middleware) throw new SafeToolError(`Required middleware "${binding.id}" is not installed.`); middleware.validate(binding.configuration); return { middleware, configuration: binding.configuration }; });
    }
    access(executor: ToolExecutor): ToolAccess { const source = executor.access || defaultToolAccess(); const entries = this.resolve(executor); if (!entries.length) return source; const base = { ...source, categories: source.categories.map(({ riskAssessment, defaultMinimumRisk, ...category }) => category) }; return entries.reduce((access, item) => item.middleware.access?.(access, item.configuration) || access, base); }
}
/** Hooks surround all opted-in tools before approval and inside the shared execution lifecycle.
 * No raw protected output is published before every result hook succeeds.
 */
export interface ToolPreparation { prepared: Record<string, unknown>; review: Record<string, unknown>; }

export class ToolMiddlewarePipeline {
    constructor(private readonly registry: ToolMiddlewareRegistry) { }
    policyRevision(executor: ToolExecutor, revision: string): string { const entries = this.registry.resolve(executor); return entries.length ? createHash('sha256').update(JSON.stringify({ revision, middleware: entries.map(({ middleware, configuration }) => ({ id: middleware.id, version: middleware.version, configuration })) })).digest('hex') : revision; }
    requiresApproval(executor: ToolExecutor): boolean { return !!executor.requiresApproval || this.registry.resolve(executor).some(item => item.middleware.requiresApproval); }
    async prepare(executor: ToolExecutor, args: Record<string, unknown>, context: ToolContext): Promise<ToolPreparation> {
        const entries = this.registry.resolve(executor); const measured = <T>(stage: string, operation: () => Promise<T>) => context.timing ? context.timing.measure(stage, operation) : operation();
        const prepared = await measured('tool.prepare_handler', () => executor.prepare(args, context));
        // Presentation hooks receive detached data; they cannot rewrite the executor's execution snapshot.
        const review = structuredClone((prepared.review || {}) as Record<string, unknown>);
        for (const { middleware, configuration } of entries) { context.signal.throwIfAborted(); await measured(`middleware.${middleware.id}.prepare`, async () => middleware.prepareReview?.(structuredClone(args), structuredClone(prepared), review, context, configuration)); }
        context.signal.throwIfAborted(); return { prepared, review };
    }
    review(executor: ToolExecutor, review: Record<string, unknown>, policy: PolicyVerdict): Record<string, unknown> { const result = structuredClone(review); for (const { middleware, configuration } of this.registry.resolve(executor)) middleware.review?.(result, policy, configuration); return result; }
    async execute(executor: ToolExecutor, args: Record<string, unknown>, prepared: Record<string, unknown>, context: ToolContext) {
        const entries = this.registry.resolve(executor); const protectedOutput = entries.some(item => item.middleware.protectsOutput);
        // Protected tools return output to the pipeline. Their direct observer writes are withheld.
        const guarded = protectedOutput && context.execution ? { ...context, execution: { id: context.execution.id, signal: context.execution.signal, output: (_chunk: Buffer) => undefined, update: (_value: object) => undefined } } : context;
        for (const { middleware, configuration } of entries) { context.signal.throwIfAborted(); await (context.timing ? context.timing.measure(`middleware.${middleware.id}.before`, async () => middleware.beforeExecute?.(guarded, configuration)) : middleware.beforeExecute?.(guarded, configuration)); }
        let executionMetadata: ToolMiddlewareResult['execution'];
        let result: Awaited<ReturnType<ToolExecutor['execute']>>;
        try { result = await (entries.some(item => item.middleware.reviewsOutputLocally) ? withLocalOutputReview(() => executor.execute(args, prepared, guarded)) : executor.execute(args, prepared, guarded)); }
        catch (error) { context.signal.throwIfAborted(); if (protectedOutput) throw new SafeToolError('Tool execution stopped or changed after review. Output withheld. Check repository state before retrying; completed effects were not rolled back.'); throw error; }
        if (protectedOutput && typeof result !== 'string') throw new SafeToolError('Protected execution did not return reviewable output. Output withheld.');
        if (typeof result === 'string') for (const { middleware, configuration } of [...entries].reverse()) {
            context.signal.throwIfAborted();
            try {
                const next: string | ToolMiddlewareResult | undefined = await (context.timing ? context.timing.measure(`middleware.${middleware.id}.result`, async () => middleware.result?.(result as string, guarded, configuration)) : middleware.result?.(result as string, guarded, configuration));
                if (typeof next === 'string') result = next;
                else if (next !== undefined) {
                    if (!next || typeof next.value !== 'string') throw new Error('Invalid middleware result.');
                    result = next.value;
                    if (next.execution) {
                        const metadata = next.execution;
                        if (Object.keys(metadata).some(key => !['state','exitCode','signal'].includes(key)) || !['passed','failed','cancelled','timed_out'].includes(metadata.state) || metadata.exitCode !== undefined && metadata.exitCode !== null && !Number.isInteger(metadata.exitCode) || metadata.signal !== undefined && metadata.signal !== null && !/^SIG[A-Z0-9]+$/.test(metadata.signal)) throw new Error('Invalid execution metadata.');
                        executionMetadata = metadata;
                    }
                }
            }
            catch { context.signal.throwIfAborted(); throw new SafeToolError('Tool finished, but output review failed. Output withheld. Side effects may already have occurred; do not retry automatically.'); }
        }
        context.signal.throwIfAborted(); if (executionMetadata) context.execution?.update(executionMetadata); return result;
    }
}

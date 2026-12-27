import { ToolPreparationAssessment } from '../../../common/task-service';
import { ToolCheckVerdict } from '../../../common/tool-policy';
import { withLocalOutputReview, withPreflightOutput } from './execution-context';
import { createHash } from 'crypto';
import { ToolContext, ToolExecutor } from './contracts';
import { ToolAccess, PolicyVerdict, defaultToolAccess, combineAccess } from './tool-access';
import { SafeToolError } from './tool-errors';

export interface ToolMiddlewareBinding { id: string; configuration: Record<string, unknown>; }
export interface ToolMiddlewareResult { value: string; execution?: { state: 'passed' | 'failed' | 'cancelled' | 'timed_out'; exitCode?: number | null; signal?: string | null }; }
export type ToolMiddlewarePhase = 'assess' | 'prepare' | 'before' | 'result';
export interface ToolMiddleware {
    readonly activity?:Partial<Record<ToolMiddlewarePhase,string>>;
    readonly id: string;
    readonly version: string;
    readonly requiresApproval?: boolean;
    readonly protectsOutput?: boolean;
    readonly reviewsOutputLocally?: boolean;
    readonly preflightOutput?: boolean;
    assess?(args: Record<string, unknown>, prepared: Readonly<Record<string, unknown>>, context: ToolContext, configuration: Record<string, unknown>): Promise<Record<string, unknown>>;
    policy?(assessment: Record<string, unknown>, policy: PolicyVerdict, configuration: Record<string, unknown>): ToolCheckVerdict;
    validate(configuration: Record<string, unknown>): void;
    access?(access: ToolAccess, configuration: Record<string, unknown>): ToolAccess;
    prepareReview?(args: Record<string, unknown>, prepared: Readonly<Record<string, unknown>>, review: Record<string, unknown>, context: ToolContext, configuration: Record<string, unknown>): Promise<void>;
    review?(review: Record<string, unknown>, policy: PolicyVerdict, configuration: Record<string, unknown>, assessment?: Record<string, unknown>): void;
    beforeExecute?(context: ToolContext, configuration: Record<string, unknown>): Promise<void>;
    result?(result: string, context: ToolContext, configuration: Record<string, unknown>): Promise<string | ToolMiddlewareResult>;
}
export class ToolMiddlewareRegistry {
    private readonly entries = new Map<string, ToolMiddleware>();
    register(middleware: ToolMiddleware): void {
        if (!/^[a-z][a-z0-9-]{0,63}$/.test(middleware.id) || !/^\d+\.\d+\.\d+$/.test(middleware.version) || this.entries.has(middleware.id)) throw new Error('Invalid or duplicate tool middleware.');
        if (middleware.policy && !middleware.assess || middleware.preflightOutput && (!middleware.assess || !middleware.policy)) throw new Error('Preflight output handling requires an assessment and a policy hook.');
        if(middleware.activity&&Object.entries(middleware.activity).some(([phase,label])=>!['assess','prepare','before','result'].includes(phase)||typeof label!=='string'||!label.trim()||label.length>120))throw new Error('Invalid middleware activity label.');
        this.entries.set(middleware.id, middleware);
    }
    resolve(executor: ToolExecutor): { middleware: ToolMiddleware; configuration: Record<string, unknown> }[] {
        if ((executor.middleware?.length || 0) > 10 || new Set(executor.middleware?.map(item => item.id)).size !== (executor.middleware?.length || 0)) throw new SafeToolError('Invalid tool middleware pipeline.');
        return (executor.middleware || []).map(binding => { const middleware = this.entries.get(binding.id); if (!middleware) throw new SafeToolError(`Required middleware "${binding.id}" is not installed.`); middleware.validate(binding.configuration); return { middleware, configuration: binding.configuration }; });
    }
    access(executor: ToolExecutor): ToolAccess { const source = executor.access || defaultToolAccess(); return this.resolve(executor).reduce((access, item) => item.middleware.access?.(access, item.configuration) || access, source); }
}
/** Hooks surround all opted-in tools before approval and inside the shared execution lifecycle.
 * No raw protected output is published before every result hook succeeds.
 */
export interface ToolPreparation { assessments: ToolPreparationAssessment[]; prepared: Record<string, unknown>; review: Record<string, unknown>; }

export class ToolMiddlewarePipeline {
    constructor(private readonly registry: ToolMiddlewareRegistry) { }
    policyRevision(executor: ToolExecutor, revision: string): string { const entries = this.registry.resolve(executor); return entries.length ? createHash('sha256').update(JSON.stringify({ revision, middleware: entries.map(({ middleware, configuration }) => ({ id: middleware.id, version: middleware.version, configuration })) })).digest('hex') : revision; }
    requiresApproval(executor: ToolExecutor): boolean { return !!executor.requiresApproval || this.registry.resolve(executor).some(item => item.middleware.requiresApproval); }
    private hook<T>(middleware:ToolMiddleware,phase:ToolMiddlewarePhase,context:ToolContext,operation:()=>Promise<T>):Promise<T>{
        const invoke=()=>context.timing?context.timing.measure(`middleware.${middleware.id}.${phase}`,operation):operation();
        const label=middleware.activity?.[phase];
        return label&&context.activity?context.activity.during({source:middleware.id,label},invoke):invoke();
    }
    async prepare(executor: ToolExecutor, args: Record<string, unknown>, context: ToolContext): Promise<ToolPreparation> {
        const entries = this.registry.resolve(executor); const assessments: ToolPreparationAssessment[] = []; const measured = <T>(stage: string, operation: () => Promise<T>) => context.timing ? context.timing.measure(stage, operation) : operation();
        const prepared = await measured('tool.prepare_handler', () => executor.prepare(args, context));
        // Presentation hooks receive detached data; they cannot rewrite the executor's execution snapshot.
        for (const { middleware, configuration } of entries) if (middleware.assess) {
            const data = await this.hook(middleware,'assess',context, () => middleware.assess!(structuredClone(args), structuredClone(prepared), context, configuration));
            if (!data || typeof data !== 'object' || Array.isArray(data)) throw new SafeToolError('Invalid tool preflight assessment.');
            assessments.push({ middleware: middleware.id, version: middleware.version, data: structuredClone(data) });
        }
        const review = structuredClone((prepared.review || {}) as Record<string, unknown>);
        for (const { middleware, configuration } of entries) { if (!middleware.prepareReview) continue; context.signal.throwIfAborted(); await this.hook(middleware,'prepare',context, async () => middleware.prepareReview?.(structuredClone(args), structuredClone(prepared), review, context, configuration)); }
        context.signal.throwIfAborted(); return { prepared, review, assessments };
    }
    private assessments(executor: ToolExecutor, values: readonly ToolPreparationAssessment[] = []) {
        const required = this.registry.resolve(executor).filter(item => item.middleware.assess);
        if (!Array.isArray(values) || values.some(value => !value || typeof value.middleware !== 'string' || typeof value.version !== 'string') || values.length !== required.length || new Set(values.map(value => value.middleware)).size !== values.length) throw new SafeToolError('Tool preflight assessment is missing or changed. Request the action again.');
        return required.map(item => {
            const value = values.find(value => value.middleware === item.middleware.id && value.version === item.middleware.version);
            if (!value || !value.data || typeof value.data !== 'object' || Array.isArray(value.data)) throw new SafeToolError('Tool preflight assessment is missing or changed. Request the action again.');
            return { ...item, data: structuredClone(value.data) };
        });
    }
    policy(executor: ToolExecutor, policy: PolicyVerdict, values?: readonly ToolPreparationAssessment[]): PolicyVerdict {
        const checks = this.assessments(executor, values).map(item => ({ source: item.middleware.id, verdict: item.middleware.policy?.(item.data, policy, item.configuration) || { decision: 'allow' as const, reasons: [] } }));
        for (const { verdict } of checks) if (!verdict || !['allow','ask','deny'].includes(verdict.decision) || !Array.isArray(verdict.reasons) || verdict.reasons.length > 20 || (verdict.decision === 'allow' ? verdict.reasons.length !== 0 : verdict.reasons.length === 0) || verdict.reasons.some(reason => !reason || Object.keys(reason).sort().join(',') !== 'code,message' || typeof reason.code !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(reason.code) || typeof reason.message !== 'string' || !reason.message.trim() || reason.message.length > 600)) throw new SafeToolError('Invalid tool preflight policy.');
        const reasons = [...policy.reasons || [], ...checks.flatMap(check => check.verdict.reasons.map(reason => ({ ...reason, source: check.source })))];
        return { ...policy, decision: combineAccess([policy.decision, ...checks.map(check => check.verdict.decision)]), ...(reasons.length ? { reasons } : {}) };
    }

    review(executor: ToolExecutor, review: Record<string, unknown>, policy: PolicyVerdict, values?: readonly ToolPreparationAssessment[]): Record<string, unknown> {
        const assessments = this.assessments(executor, values); const result = structuredClone(review);
        if (policy.reasons?.length) result.approvalReasons = structuredClone(policy.reasons);
        for (const { middleware, configuration } of this.registry.resolve(executor)) middleware.review?.(result, policy, configuration, assessments.find(item => item.middleware.id === middleware.id)?.data);
        return result;
    }
    async execute(executor: ToolExecutor, args: Record<string, unknown>, prepared: Record<string, unknown>, context: ToolContext, values?: readonly ToolPreparationAssessment[]) {
        this.assessments(executor, values);
        const entries = this.registry.resolve(executor); const protectedOutput = entries.some(item => item.middleware.protectsOutput);
        // Protected tools return output to the pipeline. Their direct observer writes are withheld.
        const guarded = protectedOutput && context.execution ? { ...context, execution: { id: context.execution.id, signal: context.execution.signal, output: (_chunk: Buffer) => undefined, update: (_value: object) => undefined } } : context;
        for (const { middleware, configuration } of entries) { if (!middleware.beforeExecute) continue; context.signal.throwIfAborted(); await this.hook(middleware,'before',context,async()=>middleware.beforeExecute?.(guarded,configuration)); }
        let executionMetadata: ToolMiddlewareResult['execution'];
        let result: Awaited<ReturnType<ToolExecutor['execute']>>;
        try { context.signal.throwIfAborted(); const invoke = () => executor.execute(args, prepared, guarded); result = await (entries.some(item => item.middleware.preflightOutput) ? withPreflightOutput(invoke) : entries.some(item => item.middleware.reviewsOutputLocally) ? withLocalOutputReview(invoke) : invoke()); }
        catch (error) { context.signal.throwIfAborted(); if (protectedOutput) throw new SafeToolError('Tool execution stopped or changed after review. Output withheld. Check repository state before retrying; completed effects were not rolled back.'); throw error; }
        if (protectedOutput && typeof result !== 'string') throw new SafeToolError('Protected execution did not return reviewable output. Output withheld.');
        if (typeof result === 'string') for (const { middleware, configuration } of [...entries].reverse()) {
            if (!middleware.result) continue;
            context.signal.throwIfAborted();
            try {
                const next: string | ToolMiddlewareResult | undefined = await this.hook(middleware,'result',context,async()=>middleware.result?.(result as string,guarded,configuration));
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

import { currentEnvironment } from '../../environments/execution-environment';
import { ToolMiddleware, ToolMiddlewareResult } from '../core/tool-middleware';
import { ToolAccess, PolicyVerdict } from '../core/tool-access';
import { ToolContext } from '../core/contracts';
import { LocalScriptReviewer, ScriptReviewer } from '../modules/local-script-review';
import { SafeToolError } from '../modules/file-tools';
import { isRiskLevel, resolveToolRisk } from '../../../common/tool-risk';
/** Local inference adapter. Input/output locations are declared by the installed tool. */
export class LocalModelReviewMiddleware implements ToolMiddleware {
    readonly id = 'local-model-review'; readonly version = '1.0.0'; readonly requiresApproval = true; readonly protectsOutput = true; readonly reviewsOutputLocally = true;
    constructor(private readonly reviewer: ScriptReviewer = new LocalScriptReviewer()) { }
    validate(configuration: Record<string, unknown>): void {
        if (!configuration || Object.keys(configuration).sort().join(',') !== 'inputArgument,minimumRisk,outputField' || !isRiskLevel(configuration.minimumRisk) || [configuration.inputArgument, configuration.outputField].some(key => typeof key !== 'string' || !/^[a-z][a-zA-Z0-9_]{0,63}$/.test(key) || ['constructor','prototype'].includes(key as string))) throw new SafeToolError('Invalid local review middleware binding.');
    }
    access(access: ToolAccess, configuration: Record<string, unknown>): ToolAccess {
        return { ...access, categories: access.categories.map(category => ({ ...category, riskAssessment: true, defaultMinimumRisk: configuration.minimumRisk as 'low' | 'medium' | 'high' })) };
    }
    async prepared(args: Record<string, unknown>, prepared: Record<string, unknown>, context: ToolContext, configuration: Record<string, unknown>): Promise<void> {
        const input = args[String(configuration.inputArgument)]; if (typeof input !== 'string' || !input || Buffer.byteLength(input) > 4096) throw new SafeToolError('Local review requires bounded text input.');
        const assessment = await this.reviewer.assess(input, context.signal);
        if (!assessment || !isRiskLevel(assessment.risk)) throw new SafeToolError('Local model returned an invalid risk assessment.');
        prepared.review = { ...(prepared.review as object), assessment };
    }
    review(prepared: Record<string, unknown>, policy: PolicyVerdict, configuration: Record<string, unknown>): void {
        const review = prepared.review as Record<string, unknown>; const assessment = review?.assessment as { risk?: unknown };
        if (!assessment || !isRiskLevel(assessment.risk)) throw new SafeToolError('A successful local assessment is required before approval.');
        prepared.review = { ...review, risk: resolveToolRisk(policy.minimumRisk || configuration.minimumRisk as 'low' | 'medium' | 'high', assessment.risk) };
    }
    async beforeExecute(context: ToolContext): Promise<void> { if (this.reviewer.ready) await this.reviewer.ready(context.signal); else await this.reviewer.redact('Local output review readiness check.', context.signal); }
    async result(result: string, context: ToolContext, configuration: Record<string, unknown>): Promise<ToolMiddlewareResult> {
        const value = JSON.parse(result); const field = String(configuration.outputField);
        if (!value || Array.isArray(value) || typeof value !== 'object' || typeof value[field] !== 'string') throw new SafeToolError('Local output review requires a declared text result field.');
        // Fail closed on unknown metadata: another field must never smuggle unreviewed output.
        const allowed = ['repository','state','exitCode','signal','truncated','sourceChanged',field];
        if (Object.keys(value).some(key => !allowed.includes(key))
            || value.repository !== undefined && (typeof value.repository !== 'string' || !/^[a-z0-9][a-z0-9-]*$/i.test(value.repository))
            || value.state !== undefined && !['passed','failed','cancelled','timed_out'].includes(value.state)
            || value.exitCode !== undefined && value.exitCode !== null && !Number.isInteger(value.exitCode)
            || value.signal !== undefined && value.signal !== null && (typeof value.signal !== 'string' || !/^SIG[A-Z0-9]+$/.test(value.signal))
            || ['truncated','sourceChanged'].some(key => value[key] !== undefined && typeof value[key] !== 'boolean')) throw new SafeToolError('Unsupported protected execution metadata.');
        const output = await this.reviewer.redact(currentEnvironment()?.mask(value[field]) ?? value[field], context.signal);
        context.signal.throwIfAborted();
        return { value: JSON.stringify({ ...value, [field]: output, outputHandling: 'local-redaction' }), ...(value.state ? { execution: { state: value.state, exitCode: value.exitCode, signal: value.signal } } : {}) };
    }
}

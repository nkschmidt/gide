import { maskRecognizableSecrets } from '../modules/sensitive-text';
import { ToolMiddleware } from '../core/tool-middleware';
import { PolicyVerdict } from '../core/tool-access';
import { ToolContext } from '../core/contracts';
import { LocalScriptReviewer, ScriptReviewer, ScriptReviewContext, validScriptAssessment } from '../modules/local-script-review';
import { SafeToolError } from '../modules/file-tools';
import { ToolCheckVerdict } from '../../../common/tool-policy';
/** Preflight-only assessment. Core composes its verdict with policy; no output inference occurs. */
export class LocalModelReviewMiddleware implements ToolMiddleware {
    readonly activity = {assess:'Local review'} as const;
    readonly id = 'local-model-review'; readonly version = '7.0.0'; readonly preflightOutput = true;
    constructor(private readonly reviewer: ScriptReviewer = new LocalScriptReviewer()) { }
    validate(configuration: Record<string, unknown>): void {
        const validName = (value: unknown) => typeof value === 'string' && /^[a-z][a-zA-Z0-9_]{0,63}$/.test(value) && !['constructor', 'prototype'].includes(value);
        const { itemContextArguments, ...fields } = configuration || {};
        if (!['inputArgument', 'inputArgument,itemIdArgument,itemInputArgument'].includes(Object.keys(fields).sort().join(',')) || Object.values(fields).some(value => !validName(value)) || itemContextArguments !== undefined && (!fields.itemInputArgument || !Array.isArray(itemContextArguments) || itemContextArguments.length > 8 || new Set(itemContextArguments).size !== itemContextArguments.length || itemContextArguments.some(value => !validName(value)))) throw new SafeToolError('Invalid local review middleware binding.');
    }

    private checked(value: Record<string, unknown>, configuration: Record<string, unknown>) {
        const { inputFindings, ...assessment } = value;
        if (!validScriptAssessment(assessment)) throw new SafeToolError('A successful local assessment is required before execution.');
        if (configuration.itemInputArgument) {
            const entries = inputFindings as { id: string; findings: number[] }[];
            if (!Array.isArray(entries) || !entries.length || entries.length > 8 || new Set(entries.map(entry => entry?.id)).size !== entries.length || entries.some(entry => !entry || Object.keys(entry).sort().join(',') !== 'findings,id' || typeof entry.id !== 'string' || !/^[a-zA-Z][a-zA-Z0-9_-]{0,39}$/.test(entry.id) || !Array.isArray(entry.findings) || new Set(entry.findings).size !== entry.findings.length || entry.findings.some(index => !Number.isInteger(index) || index < 0 || index >= assessment.findings.length)) || assessment.findings.some((_finding, index) => !entries.some(entry => entry.findings.includes(index)))) throw new SafeToolError('Batch review attribution is invalid.');
        } else if (inputFindings !== undefined) throw new SafeToolError('Unexpected review attribution.');
        return { assessment, inputs: (inputFindings || []) as { id: string; findings: number[] }[] };
    }
    async assess(args: Record<string, unknown>, prepared: Readonly<Record<string, unknown>>, context: ToolContext, configuration: Record<string, unknown>): Promise<Record<string, unknown>> {
        const selected = args[String(configuration.inputArgument)];
        if (configuration.itemInputArgument && !Array.isArray(selected)) throw new SafeToolError('Local review requires an input collection.');
        const inputs: { id: string; text: string; metadata?: Record<string, unknown> }[] = configuration.itemInputArgument && Array.isArray(selected)
            ? selected.map(item => ({ id: item?.[String(configuration.itemIdArgument)], text: item?.[String(configuration.itemInputArgument)], ...(configuration.itemContextArguments ? { metadata: Object.fromEntries((configuration.itemContextArguments as string[]).map(key => [key, item?.[key]])) } : {}) }))
            : typeof selected === 'string' ? [{ id: 'input', text: selected }] : [];
        if (!inputs.length || inputs.length > 8 || new Set(inputs.map(input => input.id)).size !== inputs.length || inputs.some(input => typeof input.id !== 'string' || !/^[a-zA-Z][a-zA-Z0-9_-]{0,39}$/.test(input.id) || typeof input.text !== 'string' || !input.text.trim()) || inputs.reduce((bytes, input) => bytes + Buffer.byteLength(input.text), 0) > 4096) throw new SafeToolError('Local review requires bounded text inputs with unique IDs.');
        if (Buffer.byteLength(JSON.stringify(inputs.map(item => item.metadata || {}))) > 4096) throw new SafeToolError('Local review input metadata exceeds its budget.');
        const collection = !!configuration.itemInputArgument;
        const input = collection ? inputs.map(item => `# BEGIN OPERATION ${item.id}${item.metadata ? '\n# Context ' + JSON.stringify(item.metadata) : ''}\n${item.text}\n# END OPERATION ${item.id}`).join('\n\n') : inputs[0].text;
        const repository = (prepared.review as { repository?: unknown } | undefined)?.repository;
        const metadata: ScriptReviewContext = { ...(collection ? { inputMode: 'batch' as const } : {}), ...(typeof repository === 'string' ? { repository: repository.slice(0,100) } : {}), ...(context.purpose ? { purpose: context.purpose.slice(0,100) } : {}), ...(context.environment ? { environment: { id: context.environment.id, revision: context.environment.revision, name: context.environment.name.slice(0,100), variables: context.environment.variables.slice(0,12), hasSecrets: context.environment.hasSecrets, variablesTruncated: context.environment.variables.length > 12 } } : {}) };
        const assessment = await this.reviewer.assess(input, context.signal, metadata);
        if (!validScriptAssessment(assessment) || assessment.findings.some(finding => !inputs.some(item => item.text.includes(finding.evidence)))) throw new SafeToolError('Local model returned an invalid or ungrounded preflight assessment.');
        return { ...assessment, ...(collection ? { inputFindings: inputs.map(item => ({ id: item.id, findings: assessment.findings.flatMap((finding, index) => item.text.includes(finding.evidence) ? [index] : []) })) } : {}) };
    }
    policy(data: Record<string, unknown>, _policy: PolicyVerdict, configuration: Record<string, unknown>): ToolCheckVerdict {
        const { assessment, inputs } = this.checked(data, configuration);
        // Only grounded findings request approval; the base policy remains authoritative.
        const reasons = assessment.findings.map((finding, index) => ({ code: finding.code, message: maskRecognizableSecrets((inputs.length ? 'Operations: ' + inputs.filter(input => input.findings.includes(index)).map(input => input.id).join(', ') + '. ' : '') + finding.message + ' Evidence: ' + finding.evidence).slice(0,600) }));
        return { decision: reasons.length ? 'ask' : 'allow', reasons };
    }
    review(review: Record<string, unknown>, _policy: PolicyVerdict, configuration: Record<string, unknown>, assessment?: Record<string, unknown>): void {
        if (!assessment) throw new SafeToolError('A successful local assessment is required before approval.');
        this.checked(assessment, configuration);
        review.assessment = structuredClone(assessment);
        review.outputHandling = 'preflight-only';
        review.warning = 'Runs with your user permissions. Output is sent to the external model without a post-execution AI scan or redaction. Preflight can miss unexpected sensitive output. Approving this exact invocation accepts the stated execution and disclosure effects. Known project environment secrets remain masked.';
    }
}

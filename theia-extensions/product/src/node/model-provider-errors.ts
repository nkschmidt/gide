import { ModelConnectionError, modelProblem, ModelProblemKind } from '../common/model-connection';
interface FailureContext { httpStatus?: number; authorization?: boolean; tools?: readonly string[]; }
/** Classify HTTP or streamed errors without copying untrusted provider messages into task history. */
export function providerReportedError(providerId: string, value: unknown, context: FailureContext = {}): ModelConnectionError {
    const record = value && typeof value === 'object' ? value as Record<string, unknown> : {};
    const raw = record.error && typeof record.error === 'object' ? record.error as Record<string, unknown> : record;
    const code = typeof raw.code === 'string' ? raw.code : typeof raw.error === 'string' ? raw.error : typeof raw.type === 'string' ? raw.type : undefined;
    const kinds: Record<string, ModelProblemKind> = {
        context_length_exceeded: 'context_limit', max_tokens_exceeded: 'context_limit',
        invalid_grant: 'authentication', token_expired: 'authentication', invalid_api_key: 'authentication', refresh_token_expired: 'authentication', revoked_token: 'authentication',
        insufficient_scope: 'access', insufficient_permissions: 'access', permission_denied: 'access',
        insufficient_quota: 'quota', rate_limit_exceeded: 'rate_limit', server_error: 'unavailable',
        invalid_function_parameters: 'request', invalid_request_error: 'request', model_not_found: 'request', unsupported_parameter: 'request', invalid_value: 'request'
    };
    let kind: ModelProblemKind = context.httpStatus ? 'request' : 'response';
    if (code && Object.prototype.hasOwnProperty.call(kinds, code)) kind = kinds[code];
    else if (context.httpStatus === 401 || context.authorization && context.httpStatus === 400) kind = 'authentication';
    else if (context.httpStatus === 403) kind = 'access';
    else if (context.httpStatus === 429) kind = 'rate_limit';
    else if ([408, 504].includes(context.httpStatus || 0)) kind = 'network';
    else if ((context.httpStatus || 0) >= 500) kind = 'unavailable';
    const problem = modelProblem(providerId, kind, context.httpStatus);
    if (code && Object.prototype.hasOwnProperty.call(kinds, code)) problem.code = code;
    if (code === 'invalid_function_parameters') {
        const index = typeof raw.param === 'string' ? /^tools\[(\d+)\]\.parameters(?:\.|$)/.exec(raw.param) : undefined;
        const tool = index ? context.tools?.[Number(index[1])] : undefined;
        if (tool && /^[a-z][a-z0-9_]{0,79}$/.test(tool)) problem.tool = tool;
        problem.message = `The provider rejected the input schema${problem.tool ? ` for tool “${problem.tool}”` : ' of a tool'}. Check the tool parameters and provider compatibility; reconnecting will not fix this.`;
    }
    return new ModelConnectionError(problem);
}
export async function providerHttpError(providerId: string, response: Response, authorization = false): Promise<ModelConnectionError> {
    let value: unknown; const reader = response.body?.getReader();
    if (reader) {
        try {
            let data = ''; let bytes = 0; const decoder = new TextDecoder();
            for (;;) { const item = await reader.read(); if (item.done) break; bytes += item.value.byteLength; if (bytes > 8192) break; data += decoder.decode(item.value, { stream: true }); }
            value = JSON.parse(data + decoder.decode());
        } catch { /* Body is optional, bounded and never displayed. */ }
        finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
    }
    return providerReportedError(providerId, value, { httpStatus: response.status, authorization });
}

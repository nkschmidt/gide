export const ModelConnectionService = Symbol('ModelConnectionService');
export const ModelConnectionServicePath = '/services/model-connections';
export type ModelProblemKind = 'authentication' | 'access' | 'rate_limit' | 'quota' | 'network' | 'unavailable' | 'context_limit' | 'request' | 'response' | 'configuration' | 'unknown';
/** Safe diagnostic data only. Never include tokens, request/response bodies or raw upstream errors. */
export interface ModelProblem { providerId: string; kind: ModelProblemKind; message: string; httpStatus?: number; code?: string; tool?: string; }
export function modelProblem(providerId: string, kind: ModelProblemKind, httpStatus?: number): ModelProblem {
    const messages: Record<ModelProblemKind, string> = {
        authentication: 'The model session is missing, expired or no longer accepted. Sign in again.',
        access: 'The provider denied model access. Check account permissions and plan access.',
        rate_limit: 'The provider rate limit was reached. Wait before continuing.',
        quota: 'The provider reports that account usage or quota is exhausted. Check account limits.',
        network: 'Could not reach the model provider. Check your internet connection, VPN or proxy.',
        unavailable: 'The model provider is temporarily unavailable. Try continuing later.',
        context_limit: 'The provider rejected the request because it exceeds the model context limit.',
        request: 'The provider rejected the model request. Check the request or model configuration.',
        response: 'The provider returned an invalid or incomplete response. You can try continuing.',
        configuration: 'The saved model connection could not be read. Check the application’s local settings and file permissions.',
        unknown: 'The cause of this model failure was not recorded. Check the connection before continuing.'
    };
    return { providerId, kind, message: messages[kind], ...(httpStatus ? { httpStatus } : {}) };
}
export class ModelConnectionError extends Error {
    constructor(readonly problem: ModelProblem) { super(problem.message); this.name = 'ModelConnectionError'; }
}
export interface ModelRecoveryAction { id: string; label: string; }
export interface ModelConnectionStatus {
    providerId: string; name: string; state: 'connected' | 'disconnected' | 'pending' | 'error';
    account?: string; problem?: ModelProblem; actions: ModelRecoveryAction[]; instructions: string[];
}
export type ModelRecovery = { kind: 'browser'; url: string } | { kind: 'instructions'; instructions: string[] };
export interface ModelConnectionService {
    list(): Promise<{ id: string; name: string }[]>;
    status(providerId: string, problem?: ModelProblemKind): Promise<ModelConnectionStatus>;
    recover(providerId: string, action: string): Promise<ModelRecovery>;
    cancel(providerId: string): Promise<void>;
}

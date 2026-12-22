import { ModelConnectionService, ModelConnectionStatus, ModelRecovery, ModelConnectionError, modelProblem, ModelProblemKind } from '../common/model-connection';
/** Provider-owned recovery. OAuth, API-key settings and instruction-only adapters share this contract. */
export interface ModelConnectionAdapter {
    readonly id: string;
    readonly name?: string;
    status(problem?: ModelProblemKind): Promise<ModelConnectionStatus>;
    recover(action: string): Promise<ModelRecovery>;
    cancel(): Promise<void>;
}
export class ModelConnections implements ModelConnectionService {
    private readonly adapters = new Map<string, ModelConnectionAdapter>();
    register(adapter: ModelConnectionAdapter): void {
        if (!/^[a-z][a-z0-9-]{0,63}$/.test(adapter.id) || this.adapters.has(adapter.id)) throw new Error('Invalid or duplicate model connection adapter.');
        this.adapters.set(adapter.id, adapter);
    }
    async list(): Promise<{ id: string; name: string }[]> { return [...this.adapters.values()].map(adapter => ({ id: adapter.id, name: adapter.name || adapter.id })); }
    async status(providerId: string, problem?: ModelProblemKind): Promise<ModelConnectionStatus> {
        const adapter = this.adapters.get(providerId);
        if (!adapter) return { providerId, name: providerId, state: 'error', actions: [], instructions: ['This model connection adapter is not installed. Enable the provider integration in the application.'] };
        try { return await adapter.status(problem); }
        catch (error) { return { providerId, name: providerId, state: 'error', actions: [], instructions: ['Check the saved provider connection and application settings.'], problem: error instanceof ModelConnectionError ? error.problem : modelProblem(providerId, 'configuration') }; }
    }
    async recover(providerId: string, action: string): Promise<ModelRecovery> {
        const adapter = this.adapters.get(providerId); if (!adapter) throw new Error('This provider connection is not installed.');
        const status = await adapter.status(); if (!status.actions.some(item => item.id === action)) throw new Error('This recovery action is no longer available. Refresh the connection status.');
        try { return await adapter.recover(action); } catch (error) { throw new Error(error instanceof ModelConnectionError ? error.message : 'Could not start connection recovery. Check the connection settings and try again.'); }
    }
    async cancel(providerId: string): Promise<void> { await this.adapters.get(providerId)?.cancel(); }
}

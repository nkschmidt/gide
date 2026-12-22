import { ModelConnectionError, modelProblem } from '../../../common/model-connection';
import { ModelProvider } from './contracts';
export interface ModelProviderSource {
    forProject(project: string): ModelProvider;
    resolve(id: string): ModelProvider;
    catalog(): { id: string; name: string }[];
}
/** Provider selection is independent of task execution; tasks persist their selected provider ID. */
export class ModelProviderRegistry implements ModelProviderSource {
    private readonly providers = new Map<string, ModelProvider>();
    private readonly projects = new Map<string, string>();
    constructor(providers: readonly ModelProvider[] = []) { for (const provider of providers) this.register(provider); }
    register(provider: ModelProvider): void {
        if (!/^[a-z][a-z0-9-]{0,63}$/.test(provider.id) || this.providers.has(provider.id)) throw new Error('Invalid or duplicate model provider.');
        this.providers.set(provider.id, provider);
    }
    resolve(id: string): ModelProvider {
        const provider = this.providers.get(id);
        if (!provider) throw new ModelConnectionError({ ...modelProblem(id || 'unconfigured', 'configuration'), message: 'This task has no available model provider. Select a model connection for the project and create a task.' });
        return provider;
    }
    selectProject(project: string, id: string): void { this.resolve(id); this.projects.set(project, id); }
    forProject(project: string): ModelProvider {
        const id = this.projects.get(project) || (this.providers.size === 1 ? this.providers.keys().next().value : undefined);
        if (!id) throw new ModelConnectionError({ ...modelProblem('unconfigured', 'configuration'), message: 'Choose and save a model connection in Settings before starting analysis or creating a task.' });
        return this.resolve(id);
    }
    catalog(): { id: string; name: string }[] { return [...this.providers.values()].map(provider => ({ id: provider.id, name: provider.name || provider.id })); }
}

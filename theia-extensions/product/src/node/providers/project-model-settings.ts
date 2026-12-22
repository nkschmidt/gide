import { realpath } from 'fs/promises';
import { ModelProviderRegistry } from '../harness/core/model-providers';
import { readProjectText, writeProjectText } from '../harness/storage/project-files';
export class ProjectModelSettings {
    constructor(private readonly models: ModelProviderRegistry) { }
    async get(project: string): Promise<{ providerId: string } | undefined> {
        project = await realpath(project);
        const text = await readProjectText(project, [], 'models.json');
        if (!text) return undefined;
        let value: { schemaVersion: number; providerId: string };
        try { value = JSON.parse(text); } catch { throw new Error('Invalid project model settings. Choose a model connection again.'); }
        if (!value || typeof value !== 'object' || value.schemaVersion !== 1 || typeof value.providerId !== 'string' || Object.keys(value).some(key => !['schemaVersion', 'providerId'].includes(key))) throw new Error('Unsupported project model settings. Choose a model connection again.');
        this.models.resolve(value.providerId); this.models.selectProject(project, value.providerId);
        return { providerId: value.providerId };
    }
    async save(project: string, providerId: string): Promise<void> {
        project = await realpath(project); this.models.resolve(providerId);
        await writeProjectText(project, [], 'models.json', JSON.stringify({ schemaVersion: 1, providerId }, undefined, 2));
        this.models.selectProject(project, providerId);
    }
}

import { ToolAccessSettings, ToolAccessSettingsStore } from '../core/tool-definitions';
import { SafeToolError } from '../modules/file-tools';
import { readProjectText, writeProjectText } from './project-files';
/** The filesystem adapter persists no part of an installed definition. */
export class FileToolAccessSettings implements ToolAccessSettingsStore {
    async read(scope: string, id: string): Promise<ToolAccessSettings> {
        const text = await readProjectText(scope, ['ide-access'], `${id}.json`);
        if (!text) return { policy: {} };
        let value: { schemaVersion: number; policy: ToolAccessSettings['policy'] };
        try { value = JSON.parse(text); } catch { throw new SafeToolError('IDE tool access settings are not valid JSON.'); }
        if (!value || value.schemaVersion !== 1 || Object.keys(value).some(key => !['schemaVersion','policy'].includes(key)) || !value.policy || typeof value.policy !== 'object' || Array.isArray(value.policy) || Object.entries(value.policy).some(([key,decision]) => !/^[a-z0-9][a-z0-9_-]{0,159}$/.test(key) || !['allow','ask','deny'].includes(decision))) throw new SafeToolError('Invalid IDE tool access settings. Only access rules may be stored here.');
        return { policy: value.policy };
    }
    async write(scope: string, id: string, settings: ToolAccessSettings): Promise<void> {
        await writeProjectText(scope, ['ide-access'], `${id}.json`, JSON.stringify({schemaVersion:1,policy:settings.policy},null,2)+'\n');
    }
}

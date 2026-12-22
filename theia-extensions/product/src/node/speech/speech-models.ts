import { createHash, randomUUID } from 'crypto';
import { createReadStream } from 'fs';
import { mkdir, readFile, writeFile, rename, rm, stat, realpath } from 'fs/promises';
import { dirname, join, relative, isAbsolute } from 'path';
import type { BackendApplicationContribution } from '@theia/core/lib/node/backend-application';
import type { Application } from '@theia/core/shared/express';
import { SpeechPreferences, SpeechStatus, speechLanguages } from '../../common/speech-service';
import { speechModels, SpeechModelArtifact, SpeechArtifact } from './catalog';

export class SpeechModels implements BackendApplicationContribution {
    private preferences: SpeechPreferences = { model: this.catalog[0].id, language: 'auto' };
    private state: SpeechStatus['state'] = 'checking'; private phase = 'Checking Parakeet';
    private completed = 0; private error?: string; private initialized?: Promise<void>;
    private preparation?: Promise<void>; private controller?: AbortController; private generation = 0; private stopped = false;
    private readonly verified = new Set<string>(); private changes = Promise.resolve();
    constructor(private readonly root: string, private readonly catalog: SpeechModelArtifact[] = speechModels,
        private readonly download: typeof fetch = fetch) { }
    private selected(): SpeechModelArtifact { return this.catalog.find(item => item.id === this.preferences.model)!; }
    private valid(value: SpeechPreferences): boolean { return !!value && this.catalog.some(item => item.id === value.model) && speechLanguages.includes(value.language); }
    private ensureInitialized(): Promise<void> {
        return this.initialized ||= (async () => {
            await mkdir(this.root, { recursive: true });
            try { const saved = JSON.parse(await readFile(join(this.root, 'settings.json'), 'utf8')); if (this.valid(saved)) this.preferences = { model: saved.model, language: saved.language }; }
            catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') { this.error = 'Voice settings could not be read. Save the settings to repair them.'; } }
        })();
    }
    onStart(): void { void this.ensureInitialized().then(() => this.install()).catch(error => { this.state = 'error'; this.error = this.message(error); }); }
    async onStop(): Promise<void> { this.stopped = true; ++this.generation; this.controller?.abort(); await this.preparation; }
    async status(): Promise<SpeechStatus> {
        await this.ensureInitialized(); const model = this.selected();
        return { ...this.preferences, state: this.state, phase: this.phase, completed: this.completed,
            total: model.files.reduce((sum, file) => sum + file.bytes, 0), error: this.error, revision: model.revision,
            models: this.catalog.map(item => ({ id: item.id, name: item.name, bytes: item.files.reduce((sum, file) => sum + file.bytes, 0) })) };
    }
    async save(value: SpeechPreferences): Promise<SpeechStatus> {
        if (!this.valid(value)) throw new Error('Choose a supported Parakeet model and language.');
        const preferences = { model: value.model, language: value.language };
        const operation = this.changes.catch(() => undefined).then(async () => {
            await this.ensureInitialized(); const temporary = join(this.root, `settings-${randomUUID()}.tmp`);
            try { await writeFile(temporary, JSON.stringify(preferences)); await rename(temporary, join(this.root, 'settings.json')); }
            finally { await rm(temporary, { force: true }); }
            const changed = preferences.model !== this.preferences.model;
            this.preferences = preferences;
            if (changed || this.state === 'error' || this.state === 'checking') this.install();
        });
        this.changes = operation; await operation; return this.status();
    }
    async modelPath(): Promise<string> {
        const status = await this.status();
        if (status.state !== 'ready') throw new Error('Parakeet is not ready. Open Settings → Voice and finish setup.');
        const model=this.selected();return join(this.directory(model),model.files[0].path);
    }
    async retry(): Promise<SpeechStatus> { await this.ensureInitialized(); if (this.state !== 'downloading') this.install(); return this.status(); }
    private message(error: unknown): string { return error instanceof Error ? error.message : 'Parakeet setup failed. Retry setup.'; }
    private directory(model: SpeechModelArtifact): string { return join(this.root, 'models', model.id, model.revision); }
    private key(model: SpeechModelArtifact, file: SpeechArtifact): string { return `${model.id}/${model.revision}/${file.path}`; }
    private async hash(file: string): Promise<string> { const hash = createHash('sha256'); for await (const chunk of createReadStream(file)) hash.update(chunk); return hash.digest('hex'); }
    private install(): void {
        if (this.stopped) return;
        this.controller?.abort(); const controller = this.controller = new AbortController(); const generation = ++this.generation;
        const model = this.selected(); this.state = 'downloading'; this.phase = `Preparing ${model.name}`; this.error = undefined; this.completed = 0;
        this.preparation = this.prepare(model, controller.signal, generation).then(() => {
            if (generation === this.generation && !this.stopped) { this.state = 'ready'; this.phase = 'Ready for local dictation'; }
        }).catch(error => {
            if (generation === this.generation && !this.stopped) { this.state = 'error'; this.phase = 'Parakeet setup failed'; this.error = this.message(error); }
        });
    }
    private async prepare(model: SpeechModelArtifact, signal: AbortSignal, generation: number): Promise<void> {
        for (const artifact of model.files) {
            signal.throwIfAborted(); const file = join(this.directory(model), artifact.path); const key = this.key(model, artifact);
            let valid = false;
            try { valid = (await stat(file)).size === artifact.bytes && (this.verified.has(key) || await this.hash(file) === artifact.sha256); } catch { /* Missing or damaged files are replaced atomically. */ }
            signal.throwIfAborted();
            if (valid) { this.verified.add(key); if (generation === this.generation) this.completed += artifact.bytes; continue; }
            this.verified.delete(key); await mkdir(dirname(file), { recursive: true });
            const temporary = `${file}.${randomUUID()}.partial`;
            if (generation === this.generation) this.phase = `Downloading ${model.name} · ${artifact.path}`;
            try {
                const response = await this.download(`https://huggingface.co/${model.repository}/resolve/${model.revision}/${artifact.path}`, { signal: AbortSignal.any([signal, AbortSignal.timeout(30 * 60 * 1000)]) });
                if (!response.ok || !response.body) throw new Error(`Could not download ${model.name} (${response.status}). Check the connection and retry.`);
                const handle = await import('fs/promises').then(fs => fs.open(temporary, 'w'));
                const hash = createHash('sha256'); let size = 0;
                try { for await (const bytes of response.body as unknown as AsyncIterable<Uint8Array>) {
                    signal.throwIfAborted(); size += bytes.length;
                    if (size > artifact.bytes) throw new Error('Parakeet file exceeded its expected size. Retry setup.');
                    await handle.writeFile(bytes); hash.update(bytes);
                    if (generation === this.generation) this.completed += bytes.length;
                } } finally { await handle.close(); }
                signal.throwIfAborted();
                if (size !== artifact.bytes || hash.digest('hex') !== artifact.sha256) throw new Error('Parakeet file checksum did not match. Retry setup.');
                await rename(temporary, file); this.verified.add(key);
            } finally { await rm(temporary, { force: true }); }
        }
    }
    /** Only verified, catalog-owned assets are served. No arbitrary filesystem paths. */
    async asset(modelId: string, revision: string, name: string): Promise<{ path: string; artifact: SpeechArtifact } | undefined> {
        const model = this.catalog.find(item => item.id === modelId && item.revision === revision);
        const artifact = model?.files.find(item => item.path === name);
        if (!model || !artifact || !this.verified.has(this.key(model, artifact))) return undefined;
        try {
            const root = await realpath(this.root); const file = await realpath(join(this.directory(model), name));
            const inside = relative(root, file);
            if (inside.startsWith('..') || isAbsolute(inside)) return undefined;
            return { path: file, artifact };
        } catch { return undefined; }
    }
    configure(app: Application): void {
        app.get('/services/governed-speech/models/:model/:revision/*', (request, response) => {
            void this.asset(request.params.model, request.params.revision, (request.params as Record<string, string>)['0']).then(asset => {
                if (!asset) { response.status(404).end(); return; }
                response.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
                response.setHeader('ETag', `"${asset.artifact.sha256}"`);
                response.sendFile(asset.path);
            }).catch(() => { if (!response.headersSent) response.status(500).end(); });
        });
    }
}

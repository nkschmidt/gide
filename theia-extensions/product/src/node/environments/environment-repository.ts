import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, chmodSync } from 'fs';
import { access, realpath } from 'fs/promises';
import { dirname, join } from 'path';
import { randomUUID } from 'crypto';
import { EnvironmentInput, EnvironmentProfile, EnvironmentService, EnvironmentSnapshot } from '../../common/environment-service';
import { SecretStore, SystemSecretStore } from './secret-store';
import { projectMutations } from '../harness/storage/mutation-queue';
interface StoredProfile extends Omit<EnvironmentProfile, 'variables'> { variables: { name: string; description: string; value?: string; secret: boolean; reference?: string }[]; }
export function validateVariableName(name: string): void {
    if (!/^[A-Z_][A-Z0-9_]{0,127}$/.test(name) || /^(?:GIT_|LD_|DYLD_|ELECTRON_|NODE_|BASH_FUNC_)/.test(name) || ['PATH','PATHEXT','HOME','USERPROFILE','TMPDIR','TMP','TEMP','SystemRoot','SYSTEMROOT','WINDIR','COMSPEC','BASH_ENV','ENV','SHELLOPTS','BASHOPTS','CDPATH','IFS','PYTHONPATH','PYTHONHOME','RUBYOPT','PERL5OPT','DOCKER_HOST','DOCKER_CONTEXT','DOCKER_CONFIG','DOCKER_CERT_PATH','DOCKER_TLS_VERIFY'].includes(name)) throw new Error('Use an uppercase environment variable name. Process-loader, executable-path and pinned connection variables are managed by the IDE.');
}
export class EnvironmentRepository implements EnvironmentService {
    private readonly db: DatabaseSync;
    constructor(file: string, readonly secrets: SecretStore = new SystemSecretStore()) { mkdirSync(dirname(file), { recursive: true, mode: 0o700 }); this.db = new DatabaseSync(file); chmodSync(file, 0o600); this.db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS environments(project TEXT NOT NULL,id TEXT NOT NULL,body TEXT NOT NULL,PRIMARY KEY(project,id));'); }
    close(): void { this.db.close(); }
    async project(path: string): Promise<string> { if (typeof path !== 'string' || path.length > 4096) throw new Error('Invalid project.'); const root = await realpath(path); await access(join(root, 'project.theia-workspace')); return root; }
    private rows(project: string): StoredProfile[] { return this.db.prepare('SELECT body FROM environments WHERE project=? ORDER BY id').all(project).map(row => JSON.parse(String(row.body))); }
    private view(profile: StoredProfile): EnvironmentProfile { const { enabled: _unused, ...visible } = profile as StoredProfile & { enabled?: boolean }; return { ...visible, variables: profile.variables.map(({ reference, ...variable }) => ({ ...variable, ...(variable.secret ? { value: undefined, configured: !!reference } : {}) })) }; }
    async list(project: string): Promise<EnvironmentProfile[]> { return this.rows(await this.project(project)).map(profile => this.view(profile)); }
    async save(project: string, input: EnvironmentInput, expectedRevision: string | null): Promise<EnvironmentProfile> {
        project = await this.project(project);
        if (!input || typeof input.name !== 'string' || !input.name.trim() || input.name.length > 100 || typeof input.description !== 'string' || input.description.length > 2000 || !Array.isArray(input.variables) || input.variables.length > 100) throw new Error('Enter an environment name, description and up to 100 variables.');
        const id = expectedRevision === null ? `env-${randomUUID()}` : input.id;
        if (typeof id !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(id)) throw new Error('Environment identity is missing. Reopen the environment before saving.');
        const names = new Set<string>(); for (const variable of input.variables) { validateVariableName(variable.name); if (names.has(variable.name) || typeof variable.secret !== 'boolean' || typeof variable.description !== 'string' || variable.description.length > 500 || variable.value !== undefined && (typeof variable.value !== 'string' || variable.value.includes('\0') || Buffer.byteLength(variable.value) > 16000)) throw new Error('Invalid or duplicate environment variable.'); if (variable.value !== undefined && [...variable.value].some(point => point.length === 1 && point.charCodeAt(0) >= 0xd800 && point.charCodeAt(0) <= 0xdfff)) throw new Error('Variable values must contain valid Unicode text.'); names.add(variable.name); }
        if (Buffer.byteLength(JSON.stringify(input)) > 64000) throw new Error('Environment exceeds its 64 KiB budget.');
        return projectMutations.run(`environments:${project}`, async () => {
            const profiles = this.rows(project); const previous = profiles.find(profile => profile.id === id); if (!previous && profiles.length >= 16) throw new Error('A project supports up to 16 environment profiles.'); if ((previous?.revision || null) !== expectedRevision) throw new Error('Environment changed. Reload before saving.');
            const created: string[] = []; const variables: StoredProfile['variables'] = [];
            try {
                for (const variable of input.variables) {
                    const old = previous?.variables.find(item => item.name === variable.name);
                    if (variable.secret) { let reference = old?.secret ? old.reference : undefined; if (variable.value !== undefined) { reference = randomUUID(); await this.secrets.set(project, reference, variable.value); created.push(reference); } if (!reference) throw new Error(`Set a secret value for ${variable.name}.`); variables.push({ name: variable.name, description: variable.description, secret: true, reference }); }
                    else variables.push({ name: variable.name, description: variable.description, secret: false, value: variable.value || '' });
                }
                const next: StoredProfile = { id, name: input.name.trim(), description: input.description, revision: randomUUID(), variables };
                this.db.exec('BEGIN IMMEDIATE');
                try { const current = this.rows(project).find(item => item.id === id); if ((current?.revision || null) !== expectedRevision) throw new Error('Environment changed while saving. Reload before trying again.'); this.db.prepare('INSERT OR REPLACE INTO environments(project,id,body) VALUES(?,?,?)').run(project, next.id, JSON.stringify(next)); this.db.exec('COMMIT'); }
                catch(error) { this.db.exec('ROLLBACK'); throw error; }
                // Old references can be orphaned if the OS store becomes unavailable; never expose or reuse them.
                for (const old of previous?.variables || []) if (old.reference && !variables.some(item => item.reference === old.reference)) await this.secrets.remove(project, old.reference).catch(() => undefined);
                return this.view(next);
            } catch (error) { for (const reference of created) await this.secrets.remove(project, reference).catch(() => undefined); throw error; }
        });
    }
    async remove(project: string, id: string, expectedRevision: string): Promise<void> { project = await this.project(project); await projectMutations.run(`environments:${project}`, async () => { const previous = this.rows(project).find(profile => profile.id === id); if (!previous || previous.revision !== expectedRevision) throw new Error('Environment changed. Reload before removing.'); for (const variable of previous.variables) if (variable.reference) await this.secrets.remove(project, variable.reference); this.db.prepare('DELETE FROM environments WHERE project=? AND id=?').run(project,id); }); }
    secretStoreStatus() { return this.secrets.status(); }
    async snapshot(project: string, id: string): Promise<EnvironmentSnapshot> { const profile = (await this.list(project)).find(item => item.id === id); if (!profile) throw new Error('Choose an environment from this project.'); return { id: profile.id, name: profile.name, revision: profile.revision, variables: profile.variables.map(item => item.name), hasSecrets: profile.variables.some(item => item.secret) }; }
    async resolve(project: string, snapshot: EnvironmentSnapshot): Promise<{ projectPath: string; variables: NodeJS.ProcessEnv; secrets: string[] }> { project = await this.project(project); const profile = this.rows(project).find(item => item.id === snapshot.id); if (!profile || profile.revision !== snapshot.revision) throw new Error('Environment changed after preparation. Request a fresh execution.'); const variables: NodeJS.ProcessEnv = {}; const secrets: string[] = []; for (const variable of profile.variables) { validateVariableName(variable.name); const value = variable.secret ? await this.secrets.get(project,variable.reference!) : variable.value || ''; variables[variable.name] = value; if (variable.secret && value) secrets.push(value); } return { projectPath: project, variables, secrets }; }
}

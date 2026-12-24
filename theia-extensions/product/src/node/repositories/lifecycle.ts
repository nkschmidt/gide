import { ResourceLockManager } from '../harness/core/resource-locks';
import { resourceLocks } from '../harness/storage/mutation-queue';
export interface RepositoryRemoval { projectPath: string; repository: string; }
/** Modules own their data. Quiesce stops producers; cleanup never deletes source or task history. */
export interface RepositoryLifecycleParticipant { readonly id: string; quiesce?(event: RepositoryRemoval): Promise<void>; cleanup?(event: RepositoryRemoval): Promise<void>; }
export interface RepositoryAccess {
    version(project: string, repository?: string): number;
    assertAvailable(project: string, repository: string): void;
    withLease<T>(project: string, repository: string, signal: AbortSignal, operation: () => Promise<T>): Promise<T>;
}
export class RepositoryLifecycle implements RepositoryAccess {
    private readonly providers: (() => readonly RepositoryLifecycleParticipant[])[] = [];
    private readonly removing = new Set<string>();
    private readonly versions = new Map<string, number>();
    version(project: string, repository?: string): number { return repository ? this.epochs.get(this.key(project, repository)) || 0 : this.versions.get(project) || 0; }
    private readonly epochs = new Map<string, number>();
    constructor(private readonly locks: ResourceLockManager = resourceLocks) {}
    registerProvider(provider: () => readonly RepositoryLifecycleParticipant[]): void { this.providers.push(provider); }
    private key(project: string, repository: string) { if (!/^[a-z0-9][a-z0-9-]*$/i.test(repository)) throw new Error('Invalid repository ID.'); return JSON.stringify([project, repository]); }
    assertAvailable(project: string, repository: string): void { if (this.removing.has(this.key(project, repository))) throw new Error('Repository is disconnecting. No new work may start.'); }
    async withLease<T>(project: string, repository: string, signal: AbortSignal, operation: () => Promise<T>): Promise<T> {
        const key = this.key(project, repository); this.assertAvailable(project, repository); const epoch = this.epochs.get(key) || 0;
        return this.locks.run([{ key: `repository-lifecycle:${key}`, mode: 'read' }], signal, async () => {
            this.assertAvailable(project, repository); if ((this.epochs.get(key) || 0) !== epoch) throw new Error('Repository connection changed. Request the operation again.');
            return operation();
        });
    }
    async remove(event: RepositoryRemoval, disconnect: () => Promise<void>): Promise<void> {
        const key = this.key(event.projectPath, event.repository); this.assertAvailable(event.projectPath, event.repository);
        this.removing.add(key); this.versions.set(event.projectPath, this.version(event.projectPath) + 1); this.epochs.set(key, (this.epochs.get(key) || 0) + 1);
        try {
            const participants = this.providers.flatMap(provider => [...provider()]);
            if (new Set(participants.map(item => item.id)).size !== participants.length) throw new Error('Duplicate repository lifecycle participant.');
            const phase = async (name: 'quiesce' | 'cleanup') => {
                const results = await Promise.allSettled(participants.map(item => item[name]?.(event)));
                const failed = results.flatMap((result, index) => result.status === 'rejected' ? [participants[index].id] : []);
                if (failed.length) throw new Error(`Repository ${name} failed in ${failed.join(', ')}. Retry disconnecting. Source files and task history were preserved.`);
            };
            await phase('quiesce');
            await this.locks.run([{ key: `repository-lifecycle:${key}`, mode: 'write' }], new AbortController().signal, async () => {
                await phase('cleanup'); await disconnect();
            });
        } finally { this.removing.delete(key); }
    }
}

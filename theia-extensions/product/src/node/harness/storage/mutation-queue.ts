import { LocalResourceLocks, ResourceLockManager } from '../core/resource-locks';
/** All adapters share the same lock provider; source-state checks still protect outside edits. */
export const resourceLocks: ResourceLockManager = new LocalResourceLocks();
export class MutationQueue {
    constructor(private readonly locks: ResourceLockManager = resourceLocks) {}
    run<T>(key: string, action: () => Promise<T>): Promise<T> { return this.locks.run([{ key, mode: 'write' }], new AbortController().signal, action); }
}
export const projectMutations = new MutationQueue();

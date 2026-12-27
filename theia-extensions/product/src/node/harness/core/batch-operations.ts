/** Declarative dependencies and bounded concurrency; adapters own execution and policy semantics. */
export interface BatchNode { id: string; dependsOn: readonly string[]; }
export interface BatchResult<T> { id: string; state: 'succeeded' | 'failed' | 'skipped' | 'cancelled'; value?: T; blockedBy?: string[]; }
export function validateBatch(nodes: readonly BatchNode[], maximum = 8): void {
    if (!Array.isArray(nodes) || !nodes.length || nodes.length > maximum || new Set(nodes.map(node => node.id)).size !== nodes.length) throw new Error('Provide a bounded batch with unique operation IDs.');
    const byId = new Map(nodes.map(node => [node.id, node]));
    for (const node of nodes) if (!/^[a-zA-Z][a-zA-Z0-9_-]{0,39}$/.test(node.id) || !Array.isArray(node.dependsOn) || new Set(node.dependsOn).size !== node.dependsOn.length || node.dependsOn.some((id: unknown) => typeof id !== 'string' || id === node.id || !byId.has(id))) throw new Error('Batch dependencies must reference other operation IDs.');
    const visiting = new Set<string>(), visited = new Set<string>();
    const visit = (id: string): void => { if (visiting.has(id)) throw new Error('Batch dependencies contain a cycle.'); if (visited.has(id)) return; visiting.add(id); for (const dependency of byId.get(id)!.dependsOn) visit(dependency); visiting.delete(id); visited.add(id); };
    for (const node of nodes) visit(node.id);
}
export async function executeBatch<N extends BatchNode, T>(nodes: readonly N[], signal: AbortSignal, concurrency: number, execute: (node: N) => Promise<{ succeeded: boolean; value: T }>, settled?: (result: BatchResult<T>) => void): Promise<BatchResult<T>[]> {
    validateBatch(nodes); if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 8) throw new Error('Invalid batch concurrency.');
    const results = new Map<string, BatchResult<T>>(), active = new Map<string, Promise<void>>();
    let observerError: unknown;
    const finish = (result: BatchResult<T>) => { results.set(result.id, result); try { settled?.(result); } catch (error) { observerError = error; } };
    while (results.size < nodes.length) {
        for (const node of nodes) {
            if (results.has(node.id) || active.has(node.id)) continue;
            if (signal.aborted) { finish({ id: node.id, state: 'cancelled' }); continue; }
            const blockedBy = node.dependsOn.filter(id => results.has(id) && results.get(id)!.state !== 'succeeded');
            if (blockedBy.length) { finish({ id: node.id, state: 'skipped', blockedBy }); continue; }
            if (active.size >= concurrency || node.dependsOn.some(id => !results.has(id))) continue;
            const promise = Promise.resolve().then(() => { signal.throwIfAborted(); return execute(node); }).then(result => finish({ id: node.id, state: result.succeeded ? 'succeeded' : signal.aborted ? 'cancelled' : 'failed', value: result.value }), () => finish({ id: node.id, state: signal.aborted ? 'cancelled' : 'failed' })).finally(() => { active.delete(node.id); });
            active.set(node.id, promise);
        }
        if (active.size) await Promise.race(active.values());
    }
    await Promise.all(active.values());
    if (observerError) throw observerError;
    return nodes.map(node => results.get(node.id)!);
}

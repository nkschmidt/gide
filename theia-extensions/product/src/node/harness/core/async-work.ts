/** Cancel one observer without cancelling shared work owned by another request. */
export function observeSharedWork<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
    signal.throwIfAborted();
    return new Promise<T>((resolve, reject) => {
        const abort = () => reject(signal.reason);
        signal.addEventListener('abort', abort, { once: true });
        operation.then(value => { signal.removeEventListener('abort', abort); if (signal.aborted) reject(signal.reason); else resolve(value); }, error => { signal.removeEventListener('abort', abort); reject(error); });
    });
}

/** Deliberately safe diagnostics that may be returned to the user and model. */
export class SafeToolError extends Error {
    constructor(message: string) { super(message); this.name = 'SafeToolError'; }
}

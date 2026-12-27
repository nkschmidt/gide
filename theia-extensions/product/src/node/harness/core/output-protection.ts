/** Known values are replaced locally without inference. No persistent secret cache. */
export class KnownSecretMasker {
    private readonly variants: string[];
    constructor(secrets: readonly string[]) { const variants=new Set<string>(); for(const secret of secrets){if(!secret)continue;variants.add(secret);variants.add(encodeURIComponent(secret));variants.add(Buffer.from(secret).toString('base64'));variants.add(JSON.stringify(secret).slice(1,-1));}this.variants=[...variants].sort((a,b)=>b.length-a.length); }
    mask(text: string): string { for(const value of this.variants)text=text.split(value).join('[REDACTED]');return text; }
}
export interface OutputProtection { clean(text: string, masker: KnownSecretMasker, signal: AbortSignal): Promise<string>; }
/** Deterministic masking only; never invokes a model. */
export class KnownSecretOutputProtection implements OutputProtection {
    async clean(text: string, masker: KnownSecretMasker, signal: AbortSignal): Promise<string> { signal.throwIfAborted(); return masker.mask(text); }
}

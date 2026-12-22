import { LocalScriptReviewer, ScriptReviewer } from '../modules/local-script-review';
/** Known values are replaced locally before any inference. No persistent secret cache. */
export class KnownSecretMasker {
    private readonly variants: string[];
    constructor(secrets: readonly string[]) { const variants=new Set<string>(); for(const secret of secrets){if(!secret)continue;variants.add(secret);variants.add(encodeURIComponent(secret));variants.add(Buffer.from(secret).toString('base64'));variants.add(JSON.stringify(secret).slice(1,-1));}this.variants=[...variants].sort((a,b)=>b.length-a.length); }
    mask(text: string): string { for(const value of this.variants)text=text.split(value).join('[REDACTED]');return text; }
}
export interface OutputProtection { clean(text: string, masker: KnownSecretMasker, signal: AbortSignal): Promise<string>; }
/** Output-only middleware, separate from environment resolution and script risk assessment. */
export class LocalOutputProtection implements OutputProtection {
    constructor(private readonly reviewer: Pick<ScriptReviewer,'redact'> = new LocalScriptReviewer()) { }
    async clean(text: string, masker: KnownSecretMasker, signal: AbortSignal): Promise<string> { signal.throwIfAborted(); const clean=await this.reviewer.redact(masker.mask(text),signal);signal.throwIfAborted();return masker.mask(clean); }
}

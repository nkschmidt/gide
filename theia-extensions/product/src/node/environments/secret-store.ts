import { createHash } from 'crypto';
export interface SecretStore { get(project: string, reference: string): Promise<string>; set(project: string, reference: string, value: string): Promise<void>; remove(project: string, reference: string): Promise<void>; status(): Promise<{ available: boolean; message: string }>; }
export interface CredentialBackend { getPassword(service: string, account: string): Promise<string | null>; setPassword(service: string, account: string, value: string): Promise<void>; deletePassword(service: string, account: string): Promise<boolean>; findCredentials(service: string): Promise<unknown[]>; }
/** No plaintext/in-memory fallback. OS support comes from the same native keytar backend Theia ships. */
export class SystemSecretStore implements SecretStore {
    constructor(private readonly load: () => CredentialBackend = () => require('keytar')) { }
    private service(project: string): string { return 'gide.environment.' + createHash('sha256').update(project).digest('hex'); }
    async get(project: string, reference: string): Promise<string> {
        try { const backend = this.load(); const manifest = JSON.parse((await backend.getPassword(this.service(project),reference)) || 'null');
            if (!manifest || manifest.kind !== 'gide-secret-v1' || !Number.isInteger(manifest.chunks) || manifest.chunks < 1 || manifest.chunks > 32) throw new Error('Missing');
            let value = ''; for (let index=0;index<manifest.chunks;index++) { const chunk = await backend.getPassword(this.service(project),`${reference}.${index}`); if(chunk===null)throw new Error('Missing'); value += chunk; } return value;
        } catch { throw new Error('The system secret store is unavailable or this secret is missing. Open Environments and set the secret again.'); }
    }
    async set(project: string, reference: string, value: string): Promise<void> {
        const chunks: string[] = []; let chunk = ''; for(const point of value){if(Buffer.byteLength(chunk+point)>1600){chunks.push(chunk);chunk='';}chunk+=point;}chunks.push(chunk);
        if(chunks.length>32)throw new Error('Secret exceeds the system store budget.');
        try { const backend=this.load(); for(let index=0;index<chunks.length;index++)await backend.setPassword(this.service(project),`${reference}.${index}`,chunks[index]); await backend.setPassword(this.service(project),reference,JSON.stringify({kind:'gide-secret-v1',chunks:chunks.length})); }
        catch { for(let index=0;index<chunks.length;index++){try{await this.load().deletePassword(this.service(project),`${reference}.${index}`);}catch{/* No plaintext fallback. */}} throw new Error('Cannot save to the system secret store. On Linux, unlock a Secret Service keyring and ensure libsecret/session D-Bus are available. No plaintext fallback is used.'); }
    }
    async remove(project: string, reference: string): Promise<void> { try { const backend=this.load(); const raw=await backend.getPassword(this.service(project),reference); if(raw===null)return; const manifest=JSON.parse(raw); if(manifest.kind!=='gide-secret-v1'||!Number.isInteger(manifest.chunks)||manifest.chunks<1||manifest.chunks>32)throw new Error('Invalid'); for(let index=0;index<manifest.chunks;index++)await backend.deletePassword(this.service(project),`${reference}.${index}`); await backend.deletePassword(this.service(project),reference); } catch { throw new Error('Cannot remove the secret from the system store. Retry when the keyring is available.'); } }
    async status() { try { await this.load().findCredentials('gide.environment.health'); return { available: true, message: 'System credential store is available.' }; } catch { return { available: false, message: 'System credential store unavailable. Linux requires libsecret and an unlocked Secret Service session; macOS/Windows require access to the user credential store. Secrets are never saved as plaintext.' }; } }
}

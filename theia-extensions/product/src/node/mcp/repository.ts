import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, chmodSync } from 'fs';
import { access, realpath } from 'fs/promises';
import { dirname, join } from 'path';
import { randomUUID } from 'crypto';
import { McpConnectionInput } from '../../common/mcp-service';
import { SecretStore, SystemSecretStore } from '../environments/secret-store';
import { projectMutations } from '../harness/storage/mutation-queue';
export interface StoredMcp extends Omit<McpConnectionInput, 'credential' | 'environment'> { id: string; revision: string; secret?: string; }
export function mcpUrl(value: string): URL {
    const url = new URL(value);
    if (url.username || url.password || url.hash || [...url.searchParams.keys()].some(key=>/(?:token|secret|password|api[_-]?key|authorization|signature|credential)/i.test(key)) || (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname)))) throw new Error('Use HTTPS, or HTTP on localhost. Put credentials in authentication fields, not the URL. Credential query parameters and fragments are not supported; use authentication fields for secrets.');
    return url;
}
export class McpRepository {
    private readonly db: DatabaseSync;
    constructor(file: string, readonly secrets: SecretStore = new SystemSecretStore()) {
        mkdirSync(dirname(file), {recursive:true, mode:0o700}); this.db = new DatabaseSync(file); chmodSync(file,0o600);
        this.db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS mcp_connections(project TEXT NOT NULL,id TEXT NOT NULL,body TEXT NOT NULL,PRIMARY KEY(project,id));');
    }
    close(): void { this.db.close(); }
    async project(value: string): Promise<string> { if (typeof value !== 'string' || value.length > 4096) throw new Error('Invalid project.'); const root = await realpath(value); await access(join(root,'project.theia-workspace')); return root; }
    async list(project: string): Promise<StoredMcp[]> { return this.db.prepare('SELECT body FROM mcp_connections WHERE project=? ORDER BY id').all(await this.project(project)).map(row=>JSON.parse(String(row.body))); }
    async get(project: string, id: string): Promise<StoredMcp> { const value=(await this.list(project)).find(c=>c.id===id); if(!value)throw new Error('MCP connection not found in this project.'); return value; }
    async credentials(project: string, value: StoredMcp): Promise<Record<string, unknown>> { return value.secret ? JSON.parse(await this.secrets.get(await this.project(project),value.secret)) : {}; }
    async save(project: string, input: McpConnectionInput, expected: string | null): Promise<StoredMcp> {
        project = await this.project(project);
        return projectMutations.run(`mcp:${project}`, async()=>{
            const allowed=new Set(['id','name','description','enabled','transport','url','program','args','auth','username','header','clientId','scopes','credential','environment','defaultDecision','policies']);
            if(input&&Object.keys(input).some(key=>!allowed.has(key)))throw new Error('Unknown MCP connection field.');
            if(!input || typeof input.name!=='string' || !input.name.trim() || input.name.length>100 || typeof input.description!=='string' || input.description.length>1000 || typeof input.enabled!=='boolean' || !['http','stdio'].includes(input.transport) || !['none','basic','bearer','api-key','oauth'].includes(input.auth) || !['allow','ask','deny'].includes(input.defaultDecision)) throw new Error('Enter a connection name, transport, authentication and policy.');
            for(const key of ['url','program','username','header','clientId','scopes'] as const)if(typeof input[key]!=='string'||input[key].length>4096||/[\0\r\n]/.test(input[key]))throw new Error('Invalid connection field.');
            if(!Array.isArray(input.args)||input.args.length>100||input.args.some(arg=>typeof arg!=='string'||arg.length>4096||arg.includes('\0')))throw new Error('Use an array of literal process arguments.');
            if(input.transport==='http')mcpUrl(input.url);else if(!input.program.trim()||input.auth!=='none')throw new Error('Local MCP needs a program and uses environment credentials, not HTTP authentication.');
            if(input.auth==='basic'&&(!input.username||input.username.includes(':')))throw new Error('Enter a Basic authentication username without a colon.');
            if(input.auth==='api-key'&&(!/^[A-Za-z][A-Za-z0-9-]{0,80}$/.test(input.header)||/^(host|connection|content-length|proxy-.*|cookie)$/i.test(input.header)))throw new Error('Enter an API key header such as X-API-Key.');
            if(!input.policies||typeof input.policies!=='object'||Array.isArray(input.policies)||Object.keys(input.policies).length>1000||Object.entries(input.policies).some(([key,value])=>!key||key.length>200||!['allow','ask','deny'].includes(value)))throw new Error('Invalid MCP tool policies.');
            const previous=expected===null?undefined:await this.get(project,input.id||'');
            if(previous&&previous.revision!==expected)throw new Error('Connection changed. Reload before saving.');
            if(!previous&&(await this.list(project)).length>=50)throw new Error('A project supports up to 50 MCP connections.');
            const id=previous?.id||`mcp-${randomUUID()}`, revision=randomUUID();
            const sameAuth=previous&&['transport','url','program','auth','username','header','clientId','scopes'].every(key=>(previous as unknown as Record<string,unknown>)[key]===(input as unknown as Record<string,unknown>)[key])&&JSON.stringify(previous.args)===JSON.stringify(input.args);
            const credentials=previous&&sameAuth?await this.credentials(project,previous):{};
            if(input.credential!==undefined){if(typeof input.credential!=='string'||input.credential.length>16000||/[\0\r\n]/.test(input.credential))throw new Error('Invalid credential.'); credentials.credential=input.credential;}
            if(input.environment!==undefined){if(!input.environment||typeof input.environment!=='object'||Array.isArray(input.environment)||Object.keys(input.environment).length>100||Object.entries(input.environment).some(([key,value])=>! /^[A-Z_][A-Z0-9_]{0,127}$/.test(key)||/^(NODE_|ELECTRON_|LD_|DYLD_|BASH_FUNC_)/.test(key)||['BASH_ENV','ENV','SHELLOPTS','BASHOPTS','PATH','PATHEXT','COMSPEC'].includes(key)||typeof value!=='string'||value.includes('\0')||value.length>16000))throw new Error('Invalid local MCP environment. Loader and executable path variables are managed by the IDE.'); credentials.environment=input.environment;}
            const {credential:_credential,environment:_environment,...fields}=input;
            const secret=Object.keys(credentials).length?`mcp:${id}:${revision}`:undefined;
            if(secret)await this.secrets.set(project,secret,JSON.stringify(credentials));
            if(previous?.auth==='oauth'&&sameAuth){let oauth:string|undefined;try{oauth=await this.secrets.get(project,`mcp-oauth:${id}:${previous.revision}`);}catch{/* Not authenticated yet. */}if(oauth)await this.secrets.set(project,`mcp-oauth:${id}:${revision}`,oauth);}
            const next:StoredMcp={...fields,id,revision,...(secret?{secret}:{})};
            try{this.db.prepare('INSERT OR REPLACE INTO mcp_connections VALUES(?,?,?)').run(project,id,JSON.stringify(next));}catch(error){if(secret)await this.secrets.remove(project,secret);throw error;}
            if(previous?.secret)await this.secrets.remove(project,previous.secret);
            if(previous)await this.secrets.remove(project,`mcp-oauth:${id}:${previous.revision}`);
            return next;
        });
    }
    async remove(project:string,id:string,expected:string):Promise<void>{project=await this.project(project);await projectMutations.run(`mcp:${project}`,async()=>{const value=await this.get(project,id);if(value.revision!==expected)throw new Error('Connection changed. Reload before removing.');if(value.secret)await this.secrets.remove(project,value.secret);await this.secrets.remove(project,`mcp-oauth:${id}:${value.revision}`);this.db.prepare('DELETE FROM mcp_connections WHERE project=? AND id=?').run(project,id);});}
}

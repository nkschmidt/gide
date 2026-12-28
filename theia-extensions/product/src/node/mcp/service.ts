import Ajv from 'ajv';
import Ajv2020 from 'ajv/dist/2020';
import { createHash } from 'crypto';
import { McpConnection, McpConnectionInput, McpService, McpTool } from '../../common/mcp-service';
import { McpRepository, StoredMcp } from './repository';
import { McpConnector, SdkMcpConnector, McpSession, McpWorkspaceScope } from './client';
import { SafeToolError } from '../harness/modules/file-tools';
const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
interface Catalog {revision:string;tools:McpTool[];}
export class ProjectMcp implements McpService {
    private readonly catalogs=new Map<string,Catalog>();
    private readonly states=new Map<string,{status:McpConnection['status'];message?:string}>();
    private readonly connector:McpConnector;
    constructor(readonly repository:McpRepository, connector?:McpConnector){this.connector=connector||new SdkMcpConnector(repository);}
    private key(project:string,id:string){return project+'\0'+id;}
    private catalogKey(project:string,id:string,workspace?:McpWorkspaceScope){return this.key(project,id)+(workspace?'\0'+workspace.id:'');}
    private invalidateCatalog(project:string,id:string){const prefix=this.key(project,id);for(const key of this.catalogs.keys())if(key===prefix||key.startsWith(prefix+'\0'))this.catalogs.delete(key);}
    async list(project:string):Promise<McpConnection[]>{project=await this.repository.project(project);const values=await this.repository.list(project);return Promise.all(values.map(async value=>{
        const {secret,...fields}=value;let credentials:Record<string,unknown>={};try{credentials=await this.repository.credentials(project,value);}catch{/* Show configuration status; connect reports actionable failure. */}
        const cached=this.catalogs.get(this.key(project,value.id));
        return {...fields,credentialConfigured:!!credentials.credential,environmentNames:Object.keys(credentials.environment as object||{}),...(this.states.get(this.key(project,value.id))||{status:'not-connected' as const}),toolCount:cached?.revision===value.revision?cached.tools.length:undefined};
    }));}
    async save(project:string,input:McpConnectionInput,expected:string|null){project=await this.repository.project(project);const saved=await this.repository.save(project,input,expected);this.invalidateCatalog(project,saved.id);this.states.delete(this.key(project,saved.id));return (await this.list(project)).find(c=>c.id===saved.id)!;}
    async remove(project:string,id:string,expected:string){project=await this.repository.project(project);await this.repository.remove(project,id,expected);this.invalidateCatalog(project,id);this.states.delete(this.key(project,id));}
    async disconnect(project:string,id:string){project=await this.repository.project(project);const saved=await this.repository.get(project,id);await this.repository.secrets.remove(project,`mcp-oauth:${id}:${saved.revision}`);this.invalidateCatalog(project,id);this.states.delete(this.key(project,id));}
    private async open(project:string,value:StoredMcp,signal:AbortSignal,interactive=false,workspace?:McpWorkspaceScope):Promise<McpSession>{if(!value.enabled)throw new SafeToolError('MCP connection is disabled in this project.');return this.connector.open(project,value,signal,interactive,workspace);}
    async connect(project:string,id:string){project=await this.repository.project(project);const saved=await this.repository.get(project,id);let session:McpSession|undefined;
        try{session=await this.open(project,saved,AbortSignal.timeout(45000),true);if(session.authorizationUrl){this.states.set(this.key(project,id),{status:'authentication-required',message:'Finish sign-in in the browser, then check the connection.'});return {authorizationUrl:session.authorizationUrl,message:'Finish sign-in in the browser, then check the connection.'};}await this.discover(project,saved,session,AbortSignal.timeout(30000));return {message:'MCP connection is ready.'};}
        catch{this.states.set(this.key(project,id),{status:saved.auth==='oauth'?'authentication-required':'error',message:'Cannot connect. Check the endpoint, installed program and authentication, then retry.'});throw new SafeToolError('Cannot connect to MCP. Check Settings > MCP: endpoint, installed program and authentication.');}
        finally{await session?.close().catch(()=>undefined);}
    }
    private async discover(project:string,saved:StoredMcp,session:McpSession,signal:AbortSignal,workspace?:McpWorkspaceScope):Promise<McpTool[]>{
        const tools:McpTool[]=[];let cursor:string|undefined;const cursors=new Set<string>();
        do{const page=await session.list(cursor,signal);tools.push(...page.tools);if(tools.length>500||JSON.stringify(tools).length>1024*1024)throw new SafeToolError('MCP catalog exceeds the supported budget (500 tools / 1 MB). Narrow the server catalog.');cursor=page.nextCursor;if(cursor){if(cursors.has(cursor))throw new Error('Invalid MCP pagination.');cursors.add(cursor);}}while(cursor);
        if(new Set(tools.map(t=>t.name)).size!==tools.length||tools.some(t=>!t.name||t.name.length>200||!t.inputSchema||typeof t.inputSchema!=='object'))throw new Error('Invalid MCP tool definitions.');
        const current=await this.repository.get(project,saved.id);if(current.revision!==saved.revision)throw new SafeToolError('MCP connection changed. Discover its tools again.');
        this.catalogs.set(this.catalogKey(project,saved.id,workspace),{revision:saved.revision,tools});if(this.catalogs.size>64)this.catalogs.delete(this.catalogs.keys().next().value!);this.states.set(this.key(project,saved.id),{status:'ready'});return tools;
    }
    async tools(project:string,id:string):Promise<McpTool[]>{return this.discoverTools(project,id,AbortSignal.timeout(45000));}
    async discoverTools(project:string,id:string,signal:AbortSignal,workspace?:McpWorkspaceScope):Promise<McpTool[]>{project=await this.repository.project(project);const saved=await this.repository.get(project,id);let session:McpSession|undefined;try{session=await this.open(project,saved,signal,false,workspace);return await this.discover(project,saved,session,signal,workspace);}catch{this.states.set(this.key(project,id),{status:'error',message:'Discovery failed. Check or reconnect in Settings > MCP.'});throw new SafeToolError('MCP discovery failed. Open Settings > MCP and check or reconnect this server.');}finally{await session?.close().catch(()=>undefined);}}
    async prepare(project:string,id:string,name:string,args:Record<string,unknown>,workspace?:McpWorkspaceScope){project=await this.repository.project(project);const saved=await this.repository.get(project,id);if(!saved.enabled)throw new SafeToolError('MCP connection disabled.');const cached=this.catalogs.get(this.catalogKey(project,id,workspace));const tool=cached?.revision===saved.revision?cached.tools.find(t=>t.name===name):undefined;if(!tool)throw new SafeToolError('Use mcp.tools to discover this server before calling a tool.');
        if(!args||typeof args!=='object'||Array.isArray(args)||JSON.stringify(args).length>64000)throw new SafeToolError('Use a bounded JSON arguments object.');
        try{const validate=new (String(tool.inputSchema.$schema||'').includes('2020-12')?Ajv2020:Ajv)({strict:false,allErrors:false,validateFormats:false}).compile(tool.inputSchema);if(!validate(args))throw new Error('Invalid arguments');}catch{throw new SafeToolError('MCP arguments do not match the discovered input schema, or that schema is unsupported.');}
        return {workspaceId:workspace?.id||'',connection:id,server:saved.name,tool:name,connectionRevision:saved.revision,schemaRevision:digest(tool),scope:'mcp-call',review:{kind:'capability',title:'MCP · '+name,target:saved.name,summary:tool.description,payload:{server:id,tool:name,arguments:args},warning:'Third-party MCP executes with its own filesystem, network and account permissions. IDE repository boundaries do not isolate this server. Cancellation is not rollback.'}};
    }
    async decision(project:string,id:string,method:string,tool?:string){project=await this.repository.project(project);const saved=await this.repository.get(project,id);return {decision:!saved.enabled?'deny' as const:method==='call'?(Object.prototype.hasOwnProperty.call(saved.policies,tool||'')?saved.policies[tool||'']:saved.defaultDecision):saved.transport==='stdio'?saved.defaultDecision:'allow' as const,revision:saved.revision};}
    async call(project:string,id:string,name:string,args:Record<string,unknown>,prepared:Record<string,unknown>,signal:AbortSignal,workspace?:McpWorkspaceScope){if(prepared.workspaceId!==(workspace?.id||''))throw new SafeToolError('MCP task workspace changed. Discover and prepare this call again.');project=await this.repository.project(project);const saved=await this.repository.get(project,id);if(saved.revision!==prepared.connectionRevision)throw new SafeToolError('MCP connection or permissions changed after review. Request the action again.');
        let session:McpSession|undefined;try{session=await this.open(project,saved,signal,false,workspace);const tools=await this.discover(project,saved,session,signal,workspace);const tool=tools.find(t=>t.name===name);if(!tool||digest(tool)!==prepared.schemaRevision)throw new SafeToolError('MCP tool schema changed after review. Inspect it and request the action again.');const result=await session.call(name,args,signal);let output=JSON.stringify(result);if(output.length>262144)throw new SafeToolError('MCP result exceeds 256 KB. Use a narrower request. The remote action may already have completed.');
            const credentials=await this.repository.credentials(project,saved);let oauth:Record<string,unknown>={};try{oauth=JSON.parse(await this.repository.secrets.get(project,`mcp-oauth:${id}:${saved.revision}`)).tokens||{};}catch{/* No stored OAuth tokens. */}
            const values=[oauth.access_token,oauth.refresh_token,oauth.id_token,credentials.credential,credentials.credential&&saved.auth==='basic'?Buffer.from(`${saved.username}:${credentials.credential}`).toString('base64'):undefined,...Object.values(credentials.environment as object||{})].filter((v):v is string=>typeof v==='string'&&v.length>2);
            for(const value of values)output=output.split(value).join('[REDACTED]');return output;
        }catch(error){signal.throwIfAborted();if(error instanceof SafeToolError)throw error;this.states.set(this.key(project,id),{status:'error',message:'Call failed. Check connection and remote state before retrying.'});throw new SafeToolError('MCP call failed. Check Settings > MCP and remote state before retrying; completed effects are not rolled back.');}finally{await session?.close().catch(()=>undefined);}
    }
    onStop(){this.connector.stop();this.repository.close();}
}

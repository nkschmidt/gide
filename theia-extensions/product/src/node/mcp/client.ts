import { ListRootsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { StdioClientTransport, getDefaultEnvironment } from '@modelcontextprotocol/sdk/client/stdio.js';
import { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { McpTool } from '../../common/mcp-service';
import { McpRepository, StoredMcp } from './repository';
import { McpOAuth } from './oauth';
export interface McpSession { list(cursor:string|undefined,signal:AbortSignal):Promise<{tools:McpTool[];nextCursor?:string}>; call(name:string,args:Record<string,unknown>,signal:AbortSignal):Promise<unknown>; close():Promise<void>; authorizationUrl?:string; }
export interface McpWorkspaceScope { readonly id: string; directory():Promise<string>; roots():Promise<{uri:string;name:string}[]>; }
export interface McpConnector { open(project:string,connection:StoredMcp,signal:AbortSignal,interactive?:boolean,workspace?:McpWorkspaceScope):Promise<McpSession>; stop():void; }
/** SDK handles MCP initialization, HTTP/SSE framing, pagination, cancellation and OAuth discovery/refresh. */
export class SdkMcpConnector implements McpConnector {
    private readonly authorizations=new Map<string,McpOAuth>();
    private readonly sessions=new Set<Client>();
    constructor(private readonly repository:McpRepository){}
    async open(project:string,connection:StoredMcp,signal:AbortSignal,interactive=false,workspace?:McpWorkspaceScope):Promise<McpSession>{
        const client=new Client({name:'gide',version:'0.1.0'},{capabilities:workspace?{roots:{listChanged:false}}:{},enforceStrictCapabilities:true});
        if(workspace)client.setRequestHandler(ListRootsRequestSchema,async()=>({roots:await workspace.roots()}));
        let transport:Transport;let provider:McpOAuth|undefined;
        const secret=await this.repository.credentials(project,connection);
        if(connection.transport==='stdio'){
            transport=new StdioClientTransport({command:connection.program,args:connection.args,cwd:workspace?await workspace.directory():project,env:{...getDefaultEnvironment(),...secret.environment as Record<string,string>||{}},stderr:'pipe',maxBufferSize:2*1024*1024});
            // Drain logs, never copy server stderr (which may contain credentials) into the model context.
            (transport as StdioClientTransport).stderr?.on('data',()=>undefined);
        }else{
            const headers:Record<string,string>={};
            if(['basic','bearer','api-key'].includes(connection.auth)){
                if(typeof secret.credential!=='string'||!secret.credential)throw new Error('MCP credentials missing. Open Settings > MCP.');
                if(connection.auth==='basic')headers.Authorization='Basic '+Buffer.from(`${connection.username}:${secret.credential}`).toString('base64');
                else if(connection.auth==='bearer')headers.Authorization='Bearer '+secret.credential;
                else headers[connection.header]=secret.credential;
            }
            if(connection.auth==='oauth'){
                provider=new McpOAuth(this.repository,project,connection);await provider.load();
            }
            const http=new StreamableHTTPClientTransport(new URL(connection.url),{requestInit:{headers,redirect:'error'},authProvider:provider,fetch:async(url,init)=>{
                const target=new URL(url instanceof Request?url.url:String(url));if(target.protocol!=='https:'&&!(target.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(target.hostname)))throw new Error('MCP requires HTTPS outside localhost.');
                return fetch(url,{...init,redirect:'error',signal:AbortSignal.any([AbortSignal.timeout(30000),...(init?.signal?[init.signal]:[])])});
            }});
            transport=http;
            if(provider&&interactive){
                const key=project+'\0'+connection.id;this.authorizations.get(key)?.close();this.authorizations.set(key,provider);
                await provider.listen(async code=>{await http.finishAuth(code);});
            }
        }
        const abort=()=>{void client.close();};signal.addEventListener('abort',abort,{once:true});
        try{await client.connect(transport,{signal,timeout:30000});}
        catch(error){await client.close().catch(()=>undefined);if(!provider?.authorizationUrl){provider?.close();throw error;}}
        finally{signal.removeEventListener('abort',abort);}
        if(provider?.authorizationUrl){return {authorizationUrl:provider.authorizationUrl,list:async()=>{throw new Error('Finish MCP authorization in the browser.');},call:async()=>{throw new Error('Finish MCP authorization in the browser.');},close:async()=>{await client.close();}};}
        provider?.close();this.sessions.add(client);
        return {
            list:async(cursor,signal)=>{const page=await client.listTools(cursor?{cursor}:{},{signal,timeout:30000});return {tools:page.tools.map(tool=>({name:tool.name,description:(tool.description||'').slice(0,2000),inputSchema:tool.inputSchema})),nextCursor:page.nextCursor};},
            call:(name,args,signal)=>client.callTool({name,arguments:args},undefined,{signal,timeout:120000}),
            close:async()=>{this.sessions.delete(client);await client.close();}
        };
    }
    stop(){for(const provider of this.authorizations.values())provider.close();for(const client of this.sessions)void client.close();this.authorizations.clear();}
}

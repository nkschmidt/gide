import { createServer, Server } from 'http';
import { randomBytes, timingSafeEqual } from 'crypto';
import { OAuthClientProvider, OAuthDiscoveryState } from '@modelcontextprotocol/sdk/client/auth.js';
import { OAuthClientInformationMixed, OAuthClientMetadata, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js';
import { McpRepository, StoredMcp } from './repository';
interface Credentials { client?: OAuthClientInformationMixed; tokens?: OAuthTokens; discovery?: OAuthDiscoveryState; }
/** One isolated authorization session per project/connection revision. Tokens never enter RPC views. */
export class McpOAuth implements OAuthClientProvider {
    private verifier?: string;
    private consumed=false;
    private stateValue=randomBytes(32).toString('hex');
    private data:Credentials={};
    private clientSecret?:string;
    private server?:Server;
    private timer?:NodeJS.Timeout;
    authorizationUrl?:string;
    redirectUrl:string|undefined;
    constructor(private readonly repository:McpRepository, private readonly project:string, private readonly connection:StoredMcp){}
    private get reference(){return `mcp-oauth:${this.connection.id}:${this.connection.revision}`;}
    async load():Promise<void>{const credentials=await this.repository.credentials(this.project,this.connection);this.clientSecret=typeof credentials.credential==='string'?credentials.credential:undefined;try{this.data=JSON.parse(await this.repository.secrets.get(this.project,this.reference));}catch{this.data={};}}
    get clientMetadata():OAuthClientMetadata{return {client_name:'GIDE',redirect_uris:this.redirectUrl?[this.redirectUrl]:[],grant_types:['authorization_code','refresh_token'],response_types:['code'],token_endpoint_auth_method:this.clientSecret?'client_secret_post':'none',...(this.connection.scopes?{scope:this.connection.scopes}:{})};}
    state(){return this.stateValue;}
    clientInformation(){return this.connection.clientId?{client_id:this.connection.clientId,...(this.clientSecret?{client_secret:this.clientSecret}:{})}:this.data.client;}
    async saveClientInformation(client:OAuthClientInformationMixed){this.data.client=client;await this.persist();}
    tokens(){return this.data.tokens;}
    async saveTokens(tokens:OAuthTokens){this.data.tokens=tokens;await this.persist();}
    async saveDiscoveryState(discovery:OAuthDiscoveryState){this.data.discovery=discovery;await this.persist();}
    discoveryState(){return this.data.discovery;}
    private async persist(){const current=await this.repository.get(this.project,this.connection.id);if(current.revision!==this.connection.revision)throw new Error('Connection changed during authorization.');await this.repository.secrets.set(this.project,this.reference,JSON.stringify(this.data));}
    redirectToAuthorization(url:URL){if(!this.server)throw new Error('MCP authentication required. Open Settings > MCP and connect this server.');if(url.protocol!=='https:'&&!(url.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(url.hostname)))throw new Error('Insecure OAuth authorization endpoint.');this.authorizationUrl=url.href;}
    saveCodeVerifier(verifier:string){this.verifier=verifier;}
    codeVerifier(){if(!this.verifier)throw new Error('OAuth session expired. Connect again.');return this.verifier;}
    async invalidateCredentials(scope:'all'|'client'|'tokens'|'verifier'|'discovery'){if(scope==='all'||scope==='tokens')delete this.data.tokens;if(scope==='all'||scope==='client')delete this.data.client;if(scope==='all'||scope==='discovery')delete this.data.discovery;if(scope==='all'||scope==='verifier')this.verifier=undefined;await this.persist();}
    async listen(finish:(code:string)=>Promise<void>):Promise<void>{
        this.server=createServer((request,response)=>{
            const url=new URL(request.url||'/',this.redirectUrl);
            if(request.method!=='GET'||url.pathname!=='/mcp/callback'){response.writeHead(404).end();return;}
            const state=url.searchParams.get('state')||'';const expected=Buffer.from(this.stateValue),actual=Buffer.from(state);
            if(actual.length!==expected.length||!timingSafeEqual(actual,expected)){response.writeHead(400).end('Invalid authorization state.');return;}
            if(this.consumed){response.writeHead(409).end('Authorization callback already used.');return;}
            const code=url.searchParams.get('code');if(!code||url.searchParams.has('error')){response.writeHead(400).end('Authorization was not completed. Return to GIDE and connect again.');this.close();return;}
            // Single use: close the listener before exchanging the authorization code.
            this.consumed=true;this.close(true); void finish(code).then(()=>response.writeHead(200,{'Content-Type':'text/plain','Cache-Control':'no-store'}).end('MCP connected. You can return to GIDE.')).catch(()=>response.writeHead(400,{'Content-Type':'text/plain','Cache-Control':'no-store'}).end('Authorization failed. Return to GIDE and connect again.')).finally(()=>this.close());
        });
        await new Promise<void>((resolve,reject)=>{this.server!.once('error',reject);this.server!.listen(0,'127.0.0.1',()=>resolve());});
        const address=this.server.address();if(!address||typeof address==='string')throw new Error('Cannot start OAuth callback.');
        this.redirectUrl=`http://127.0.0.1:${address.port}/mcp/callback`;
        // Dynamically registered clients include the callback URI; register this session's URI afresh.
        if(!this.connection.clientId)delete this.data.client;
        this.timer=setTimeout(()=>this.close(),5*60*1000);this.timer.unref();
    }
    close(preserveVerifier=false){if(this.timer)clearTimeout(this.timer);this.server?.close();this.server=undefined;if(!preserveVerifier)this.verifier=undefined;}
}

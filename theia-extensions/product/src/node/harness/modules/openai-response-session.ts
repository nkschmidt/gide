import WebSocket = require('@theia/core/shared/ws');
import { createHash } from 'crypto';
import { LocalResourceLocks } from '../core/resource-locks';
import { ExecutionTiming } from '../core/performance';
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
interface Session { socket: WebSocket; owner: string; settings: string; prefix: string[]; responseId?: string; idle?: ReturnType<typeof setTimeout>; }
/** Connection-local continuation only. No provider responses or prompts are persisted here. */
export class OpenAiResponseSessions {
    private readonly sessions = new Map<string, Session>();
    private readonly unsupported = new Map<string, number>();
    private readonly locks = new LocalResourceLocks();
    constructor(private readonly connect: (url: string, token: string) => WebSocket = (url, token) => new WebSocket(url, { headers: { Authorization: `Bearer ${token}` }, handshakeTimeout: 5000, maxPayload: 2000000 })) {}
    close(): void { for (const key of this.sessions.keys()) this.drop(key); }
    private drop(key: string): void { const session = this.sessions.get(key); if (!session) return; this.sessions.delete(key); clearTimeout(session.idle); session.socket.on('error', () => undefined); session.socket.terminate(); }
    async stream(key: string, url: string, token: string, body: Record<string, unknown>, signal: AbortSignal, timing?: ExecutionTiming): Promise<Response | undefined> {
        const owner = digest([url,token]); if ((this.unsupported.get(owner) || 0) > Date.now()) return undefined;
        let release!: () => void; const done = new Promise<void>(resolve => { release = resolve; });
        let ready!: (response: Response | undefined) => void; let fail!: (error: unknown) => void;
        const response = new Promise<Response | undefined>((resolve,reject) => { ready=resolve; fail=reject; });
        void this.locks.run([{key,mode:'write'}],signal,async()=>{
            let session = this.sessions.get(key);
            if (session && (session.owner !== owner || session.socket.readyState !== WebSocket.OPEN)) { this.drop(key); session=undefined; }
            if (!session) {
                try {
                    const open = async () => {
                        signal.throwIfAborted(); const socket = this.connect(url,token);
                        await new Promise<void>((resolve,reject)=>{
                            const cleanup = () => { socket.off('open',opened); socket.off('error',failed); socket.off('close',closed); signal.removeEventListener('abort',abort); };
                            const opened=()=>{cleanup();socket.on('error',()=>undefined);resolve();}; const failed=()=>{cleanup();socket.on('error',()=>undefined);socket.terminate();reject(new Error('WebSocket unavailable'));}; const closed=()=>failed(); const abort=()=>{failed();};
                            socket.once('open',opened); socket.once('error',failed); socket.once('close',closed); signal.addEventListener('abort',abort,{once:true});
                            if(signal.aborted)abort();
                        });
                        return socket;
                    };
                    const socket = timing ? await timing.measure('provider.connect',open) : await open();
                    if(this.sessions.size>=16)this.drop(this.sessions.keys().next().value!);
                    session={socket,owner,settings:'',prefix:[]};this.sessions.set(key,session);
                } catch { signal.throwIfAborted(); if(this.unsupported.size>=16)this.unsupported.delete(this.unsupported.keys().next().value!);this.unsupported.set(owner,Date.now()+300000);ready(undefined);release();return; }
            }
            clearTimeout(session.idle); const active=session;
            const input=body.input as unknown[]; const hashes=input.map(digest);
            const { input: _input, instructions: _instructions, stream: _stream, ...settings }=body;
            // Responses replaces top-level instructions on each continuation; always send the latest snapshot.
            const settingsKey=digest(settings); let previous=active.settings===settingsKey && active.responseId && active.prefix.length<=hashes.length && active.prefix.every((hash,index)=>hashes[index]===hash) ? active.responseId : undefined;
            let retried=false; let bytes=0; let emitted=false;
            const encoder=new TextEncoder();
            const stream=new ReadableStream<Uint8Array>({start: controller=>{
                const cleanup=()=>{active.socket.off('message',message);active.socket.off('error',error);active.socket.off('close',closed);signal.removeEventListener('abort',abort);release();};
                const error=()=>{cleanup();this.drop(key);try{controller.error(new Error('Response connection ended before completion.'));}catch{ /* already cancelled */ }};
                const closed=()=>error(); const abort=()=>error();
                const send=()=>{
                    const delta=previous?input.slice(active.prefix.length):input;
                    timing?.metric?.('provider.transport',{mode:'websocket',inputItems:input.length,sentItems:delta.length,continuation:previous?'reused':'reset'});
                    const {stream:_stream,...payload}=body;
                    active.socket.send(JSON.stringify({...payload,type:'response.create',input:delta,...(previous?{previous_response_id:previous}:{})}),failure=>{if(failure)error();});
                };
                const message=(raw:WebSocket.RawData)=>{
                    try {
                        bytes+=Buffer.byteLength(raw.toString());if(bytes>2000000)throw new Error('Response too large');
                        const event=JSON.parse(raw.toString());
                        if(!emitted && !retried && previous && (event.error?.code==='previous_response_not_found'||event.response?.error?.code==='previous_response_not_found')) {retried=true;previous=undefined;active.responseId=undefined;active.prefix=[];send();return;}
                        if(event.type==='response.completed' && event.response?.status==='completed' && Array.isArray(event.response.output)) {
                            active.settings=settingsKey;active.responseId=typeof event.response.id==='string'?event.response.id:undefined;
                            active.prefix=[...hashes,...event.response.output.map(digest)];
                            controller.enqueue(encoder.encode('data: '+JSON.stringify(event)+'\n\n'));cleanup();
                            // Guard idle transport failures until the next request installs its handlers.
                            active.idle=setTimeout(()=>this.drop(key),60000);active.idle.unref();controller.close();return;
                        }
                        if(typeof event.type==='string' && (event.type.startsWith('response.output_') || event.type.startsWith('response.function_call_') || event.type.startsWith('response.reasoning_')))emitted=true;
                        controller.enqueue(encoder.encode('data: '+JSON.stringify(event)+'\n\n'));
                        if(['error','response.failed','response.incomplete'].includes(event.type)){cleanup();this.drop(key);controller.close();}
                    }catch{error();}
                };
                active.socket.on('message',message);active.socket.once('error',error);active.socket.once('close',closed);signal.addEventListener('abort',abort,{once:true});
                if(signal.aborted)abort();else send();
            },cancel:()=>{this.drop(key);release();}});
            ready(new Response(stream,{headers:{'Content-Type':'text/event-stream'}}));
            await done;
        }).catch(error=>{release();fail(error);});
        return response;
    }
}

import { SpeechStatus, SpeechLanguage, SpeechService, SpeechResult } from '../../common/speech-service';
export interface SpeechRecognizer { load(status: SpeechStatus): Promise<void>; transcribe(audio: Float32Array, language: SpeechLanguage, onPartial?: (text: string) => void): Promise<SpeechResult>; dispose(): void; }
/** Browser captures/gates speech; the connected IDE performs native inference. */
export class NativeSpeechRecognizer implements SpeechRecognizer {
    private worker?: Worker; private sequence = 0;
    private readonly active = new Set<string>();
    private readonly pending = new Map<number, { resolve(value: boolean): void; reject(error: Error): void; timer: ReturnType<typeof setTimeout> }>();
    constructor(private readonly service: () => SpeechService) { }
    private request(message: Record<string, unknown>, transfer: Transferable[] = []): Promise<boolean> {
        if (!this.worker) {
            this.worker = new Worker(new URL('speech/speech-gate-worker.js', document.baseURI), { type: 'module', name: 'Local speech detection' });
            this.worker.onmessage = event => { const pending=this.pending.get(event.data.id);if(!pending)return;this.pending.delete(event.data.id);clearTimeout(pending.timer);event.data.error?pending.reject(new Error(event.data.error)):pending.resolve(event.data.result); };
            this.worker.onerror=()=>this.dispose();
        }
        const id=++this.sequence;
        return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{this.pending.delete(id);reject(new Error('Local speech detection timed out.'));this.dispose();},30000);this.pending.set(id,{resolve,reject,timer});this.worker!.postMessage({...message,id},transfer);});
    }
    async load(_status: SpeechStatus): Promise<void> { await Promise.all([this.request({type:'load'}),this.service().prepareRecognition()]); }
    async transcribe(audio: Float32Array, _language: SpeechLanguage): Promise<SpeechResult> {
        const requestId=crypto.randomUUID();this.active.add(requestId);
        try {
            if(!await this.request({type:'detect',audio:audio.slice()}, []))return{text:'',words:[]};
            if(!this.active.has(requestId))throw new Error('Local recognition stopped.');
            const bytes=new Uint8Array(audio.buffer,audio.byteOffset,audio.byteLength);let binary='';
            for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
            return await this.service().recognize(requestId,btoa(binary));
        } finally { this.active.delete(requestId); }
    }
    dispose(): void { this.worker?.terminate();this.worker=undefined;for(const id of this.active)void this.service().cancelRecognition(id).catch(()=>undefined);this.active.clear();for(const pending of this.pending.values()){clearTimeout(pending.timer);pending.reject(new Error('Local speech detection stopped.'));}this.pending.clear(); }
}

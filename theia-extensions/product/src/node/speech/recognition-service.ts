import { LocalResourceLocks } from '../harness/core/resource-locks';
import { SpeechResult } from '../../common/speech-service';
import { SpeechModels } from './speech-models';
import { ParakeetEngine, SpeechRecognitionEngine } from './native-engine';
export class SpeechRecognition {
    private readonly queue = new LocalResourceLocks();
    private readonly requests = new Map<string,AbortController>();
    constructor(private readonly models: SpeechModels, private readonly engine: SpeechRecognitionEngine = new ParakeetEngine()) { }
    async prepareRecognition(): Promise<void> { await this.engine.prepare(await this.models.modelPath()); }
    async recognize(id: string, pcm: string): Promise<SpeechResult> {
        if (typeof id!=='string'|| !/^[a-zA-Z0-9-]{1,100}$/.test(id) || this.requests.has(id)) throw new Error('Invalid speech request.');
        if (typeof pcm!=='string'||pcm.length>1706668|| !/^[A-Za-z0-9+/]+={0,2}$/.test(pcm)) throw new Error('Invalid speech audio.');
        const audio=Buffer.from(pcm,'base64');
        if(!audio.length||audio.length%4||audio.length>16000*20*4)throw new Error('Speech audio exceeds the recognition window.');
        for(let i=0;i<audio.length;i+=4)if(!Number.isFinite(audio.readFloatLE(i)))throw new Error('Invalid speech sample.');
        if(this.requests.size>=8)throw new Error('The local speech queue is full. Retry the voice message shortly.');
        const controller=new AbortController();this.requests.set(id,controller);
        try{return await this.queue.run([{key:'speech',mode:'write'}],controller.signal,async()=>{await this.prepareRecognition();controller.signal.throwIfAborted();return this.engine.transcribe(audio,controller.signal);});}
        finally{this.requests.delete(id);}
    }
    async cancelRecognition(id: string): Promise<void> { this.requests.get(id)?.abort(); }
    onStop(): void { for(const controller of this.requests.values())controller.abort();this.engine.dispose(); }
}

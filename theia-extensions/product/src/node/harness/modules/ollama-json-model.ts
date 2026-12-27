import { createHash } from 'crypto';
import { performance } from 'perf_hooks';
import { DEFAULT_LOCAL_MODEL } from '../../../common/project-service';
import { SafeToolError } from '../core/tool-errors';
import { LocalJsonModel, LocalJsonOptions, LocalModelOutputError, LocalInferenceCoordinator, currentLocalInferenceTiming } from '../core/local-inference';
const coordinator=new LocalInferenceCoordinator();
export interface OllamaJsonConfiguration { model?:string; request?:typeof fetch; coordinator?:LocalInferenceCoordinator; }
/** Fixed loopback transport; no remote fallback and no prompt/output telemetry. */
export class OllamaJsonModel implements LocalJsonModel {
    readonly id:string;
    private healthyUntil=0;
    private readonly request:typeof fetch;
    private readonly coordinator:LocalInferenceCoordinator;
    constructor(configuration:OllamaJsonConfiguration={}){
        this.id=configuration.model||DEFAULT_LOCAL_MODEL;
        if(!/^[a-zA-Z0-9][a-zA-Z0-9:._/-]{0,99}$/.test(this.id))throw Error('Invalid local model identifier.');
        this.request=configuration.request||fetch;this.coordinator=configuration.coordinator||coordinator;
    }
    async ready(signal:AbortSignal):Promise<void>{
        signal.throwIfAborted();if(Date.now()<this.healthyUntil)return;
        try{const response=await this.request('http://127.0.0.1:11434/api/tags',{redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(3000)])});if(!response.ok)throw Error();const value=await response.json() as {models?:{name:string}[]};if(!value.models?.some(item=>item.name===this.id))throw Error();this.healthyUntil=Date.now()+5000;}
        catch{signal.throwIfAborted();throw new SafeToolError('Installed local review model is unavailable. Check Local Model status before continuing.');}
    }
    async json(instruction:string,data:string,signal:AbortSignal,options?:LocalJsonOptions):Promise<unknown>{
        if(options?.examples&&(options.examples.length>8||options.examples.some(example=>typeof example.input!=='string')))throw new SafeToolError('Invalid local inference examples.');
        if(options?.maxTokens!==undefined&&(!Number.isInteger(options.maxTokens)||options.maxTokens<1||options.maxTokens>4096))throw new SafeToolError('Invalid local inference output budget.');
        if(Buffer.byteLength(instruction+data+JSON.stringify({schema:options?.schema,examples:options?.examples}))>16000)throw new SafeToolError('Local review input exceeds its context budget.');
        const timing=currentLocalInferenceTiming();
        await (timing?timing.measure('local.readiness',()=>this.ready(signal)):this.ready(signal));
        const key=createHash('sha256').update(JSON.stringify({model:this.id,instruction,data,options})).digest('hex');
        return this.coordinator.run(key,'ollama:127.0.0.1:11434',signal,abort=>this.generate(instruction,data,abort,options),timing);
    }
    private async generate(instruction:string,data:string,signal:AbortSignal,options?:LocalJsonOptions):Promise<unknown>{
        const timing=currentLocalInferenceTiming(),started=performance.now();let status='failed';
        const usage:Record<string,string|number>={model:this.id};
        const abort=AbortSignal.any([signal,AbortSignal.timeout(180000)]);
        try{
            const response=await this.request('http://127.0.0.1:11434/api/chat',{method:'POST',redirect:'error',signal:abort,headers:{'Content-Type':'application/json'},body:JSON.stringify({model:this.id,stream:false,think:false,keep_alive:'10m',format:options?.schema||'json',options:{num_ctx:8192,num_predict:options?.maxTokens||1536,temperature:0},messages:[{role:'system',content:instruction},...(options?.examples||[]).flatMap(example=>[{role:'user',content:example.input},{role:'assistant',content:JSON.stringify(example.output)}]),{role:'user',content:data}]})});
            if(!response.ok||!response.body)throw Error();
            const reader=response.body.getReader(),decoder=new TextDecoder();let body='',bytes=0;
            try{for(;;){const chunk=await reader.read();if(chunk.done)break;bytes+=chunk.value.length;if(bytes>32768)throw Error();body+=decoder.decode(chunk.value,{stream:true});}}finally{await reader.cancel();}
            const result=JSON.parse(body+decoder.decode());
            const ns=(key:string):number|undefined=>typeof result[key]==='number'&&Number.isFinite(result[key])&&result[key]>=0?result[key]/1e6:undefined;
            const load=ns('load_duration'),prompt=ns('prompt_eval_duration'),decode=ns('eval_duration'),total=ns('total_duration');
            if(decode!==undefined)usage.generationMs=decode;
            for(const [stage,value] of [['local.load',load],['local.prefill',prompt],['local.decode',decode]] as const)if(value!==undefined)timing?.record?.(stage,value);
            if(total!==undefined){if(load!==undefined&&prompt!==undefined&&decode!==undefined)timing?.record?.('local.runtime_other',Math.max(0,total-load-prompt-decode));timing?.record?.('local.transport_wait',Math.max(0,performance.now()-started-total));}
            for(const [field,key] of [['inputTokens','prompt_eval_count'],['outputTokens','eval_count']] as const)if(Number.isSafeInteger(result[key])&&result[key]>=0)usage[field]=result[key];
            if(result.done!==true||result.done_reason==='length'||typeof result.message?.content!=='string')throw new LocalModelOutputError('Local model output is incomplete.');
            let value:unknown;try{value=JSON.parse(result.message.content);}catch{throw new LocalModelOutputError('Local model output is not valid JSON.');}
            status='succeeded';return value;
        }catch(error){if(abort.aborted)status='cancelled';else if(error instanceof LocalModelOutputError){status='invalid';timing?.metric?.('local.validation',{reason:'protocol'});}signal.throwIfAborted();if(error instanceof LocalModelOutputError)throw error;throw new SafeToolError('Local safety review is unavailable or incomplete. Check the installed local model. Successful local review is required before continuing.');}
        finally{timing?.record?.('local.request',performance.now()-started);timing?.metric?.('local.inference',{...usage,status});}
    }
}

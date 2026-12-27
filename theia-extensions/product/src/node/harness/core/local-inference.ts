import { AsyncLocalStorage } from 'async_hooks';
import { performance } from 'perf_hooks';
import { ExecutionTiming } from './performance';
import { ResourceLockManager, LocalResourceLocks } from './resource-locks';
import { observeSharedWork } from './async-work';
import { SafeToolError } from './tool-errors';

export class LocalModelOutputError extends SafeToolError {}
export interface LocalJsonOptions { maxTokens?:number; schema?:Record<string,unknown>; examples?:readonly {input:string;output:unknown}[]; }
export interface LocalJsonModel { readonly id:string; ready?(signal:AbortSignal):Promise<void>; json(instruction:string,data:string,signal:AbortSignal,options?:LocalJsonOptions):Promise<unknown>; }
const observation = new AsyncLocalStorage<ExecutionTiming>();
/** Observation belongs to the invocation, never to its prompt or authorization. */
export const currentLocalInferenceTiming=():ExecutionTiming|undefined=>observation.getStore();
export const observeLocalInference=<T>(timing:ExecutionTiming,operation:()=>Promise<T>):Promise<T>=>observation.run(timing,operation);
interface Flight { controller:AbortController; promise:Promise<unknown>; observers:number; }
/** Share exact inference work, not approvals. Each observer retains independent cancellation. */
export class LocalInferenceCoordinator {
    private readonly cache=new Map<string,{at:number;value:unknown}>();
    private readonly flights=new Map<string,Flight>();
    constructor(private readonly locks:ResourceLockManager=new LocalResourceLocks(),private readonly ttlMs=30000,private readonly capacity=32){}
    async run(key:string,resource:string,signal:AbortSignal,operation:(signal:AbortSignal)=>Promise<unknown>,timing?:ExecutionTiming):Promise<unknown>{
        signal.throwIfAborted();const cached=this.cache.get(key);
        if(cached&&Date.now()-cached.at<this.ttlMs){timing?.metric?.('local.cache',{decision:'hit'});return structuredClone(cached.value);}
        let flight=this.flights.get(key);
        if(flight?.controller.signal.aborted)flight=undefined;
        const joined=!!flight,waitingAt=performance.now();
        if(!flight){
            const controller=new AbortController(),created:Flight={controller,promise:Promise.resolve(),observers:0};
            const queuedAt=performance.now();let entered=false;
            created.promise=this.locks.run([{key:resource,mode:'write'}],controller.signal,async()=>{
                entered=true;timing?.record?.('local.queue',performance.now()-queuedAt);
                return operation(controller.signal);
            }).then(value=>{if(!controller.signal.aborted&&this.ttlMs>0){if(this.cache.size>=this.capacity)this.cache.delete(this.cache.keys().next().value!);this.cache.set(key,{at:Date.now(),value:structuredClone(value)});}return value;}).finally(()=>{
                if(!entered)timing?.record?.('local.queue',performance.now()-queuedAt);
                if(this.flights.get(key)===created)this.flights.delete(key);
            });
            void created.promise.catch(()=>{});this.flights.set(key,created);flight=created;
        }else timing?.metric?.('local.cache',{decision:'joined'});
        flight.observers++;
        try{return structuredClone(await observeSharedWork(flight.promise,signal));}
        finally{if(joined)timing?.record?.('local.shared_wait',performance.now()-waitingAt);if(--flight.observers===0)flight.controller.abort();}
    }
}

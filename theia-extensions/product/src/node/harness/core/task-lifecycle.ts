import { Action, Task } from '../../../common/task-service';
import { ToolContext } from './contracts';
import { SafeToolError } from './tool-errors';
/** Cross-cutting obligations are independent of editable workflow steps. */
export interface TaskLifecycleParticipant {
    readonly id:string;
    applies?(task:Task):boolean;
    /** Stable observed state only: omit timestamps, generated IDs and prose. */
    progress?(task:Task):unknown;
    observe(task:Task,context:ToolContext):Promise<void>;
    afterAction?(task:Task,action:Action,context:ToolContext):Promise<void>;
    instructions(task:Task):string;
    references(task:Task):readonly string[];
    assertSettled(task:Task):void;
}
export class TaskLifecycleFailure extends SafeToolError {
    readonly code?:string;
    constructor(readonly participant:string,readonly phase:'observe'|'after-action',error:unknown){
        const raw=(error as {code?:unknown}|undefined)?.code;
        const code=typeof raw==='string'&&/^[A-Z_0-9]{1,40}$/.test(raw)?raw:undefined;
        super(`Task lifecycle check "${participant}" failed during ${phase}${code?' ('+code+')':''}. The task is paused. Continue retries the check; completed actions are not repeated.`);
        this.code=code;
    }
}
export class TaskLifecycle {
    private readonly participants=new Map<string,TaskLifecycleParticipant>();
    register(participant:TaskLifecycleParticipant){if(this.participants.has(participant.id))throw new Error('Duplicate task lifecycle participant.');this.participants.set(participant.id,participant);}
    private active(task:Task){return [...this.participants.values()].filter(participant=>participant.applies?.(task)!==false);}
    async observe(task:Task,context:ToolContext){for(const participant of this.active(task))try{await participant.observe(task,context);}catch(error){context.signal.throwIfAborted();if(error instanceof SafeToolError)throw error;throw new TaskLifecycleFailure(participant.id,'observe',error);}}
    async afterAction(task:Task,action:Action,context:ToolContext){for(const participant of this.active(task))try{await participant.afterAction?.(task,action,context);}catch(error){context.signal.throwIfAborted();if(error instanceof SafeToolError)throw error;throw new TaskLifecycleFailure(participant.id,'after-action',error);}}
    progress(task:Task):Record<string,unknown>{
        const state:Record<string,unknown>={};
        for(const participant of this.active(task))try{const value=participant.progress?.(task);if(value!==undefined)state[participant.id]=value;}catch{/* A faulty observer cannot grant progress or roll back a completed operation. */}
        return state;
    }
    instructions(task:Task){return this.active(task).map(p=>p.instructions(task)).filter(Boolean).join('\n');}
    references(task:Task){return [...new Set(this.active(task).flatMap(p=>[...p.references(task)]))];}
    assertSettled(task:Task){for(const participant of this.active(task))participant.assertSettled(task);}
    async assertCompletion(task:Task,context:ToolContext){await this.observe(task,context);this.assertSettled(task);}
    pending(task:Task){try{this.assertSettled(task);return false;}catch(error){if(error instanceof SafeToolError)return true;throw error;}}
}

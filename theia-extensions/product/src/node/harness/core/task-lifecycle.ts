import { Action, Task } from '../../../common/task-service';
import { ToolContext } from './contracts';
import { SafeToolError } from '../modules/file-tools';
/** Cross-cutting obligations are independent of editable workflow steps. */
export interface TaskLifecycleParticipant {
    readonly id:string;
    /** Stable observed state only: omit timestamps, generated IDs and prose. */
    progress?(task:Task):unknown;
    observe(task:Task,context:ToolContext):Promise<void>;
    afterAction?(task:Task,action:Action,context:ToolContext):Promise<void>;
    instructions(task:Task):string;
    references(task:Task):readonly string[];
    assertSettled(task:Task):void;
}
export class TaskLifecycle {
    private readonly participants=new Map<string,TaskLifecycleParticipant>();
    register(participant:TaskLifecycleParticipant){if(this.participants.has(participant.id))throw new Error('Duplicate task lifecycle participant.');this.participants.set(participant.id,participant);}
    async observe(task:Task,context:ToolContext){if(task.kind==='repository-analysis')return;for(const participant of this.participants.values())await participant.observe(task,context);}
    async afterAction(task:Task,action:Action,context:ToolContext){if(task.kind==='repository-analysis')return;for(const participant of this.participants.values())await participant.afterAction?.(task,action,context);}
    progress(task:Task):Record<string,unknown>{
        const state:Record<string,unknown>={};
        for(const participant of this.participants.values())try{const value=participant.progress?.(task);if(value!==undefined)state[participant.id]=value;}catch{/* A faulty observer cannot grant progress or roll back a completed operation. */}
        return state;
    }
    instructions(task:Task){return [...this.participants.values()].map(p=>p.instructions(task)).filter(Boolean).join('\n');}
    references(task:Task){return [...new Set([...this.participants.values()].flatMap(p=>[...p.references(task)]))];}
    assertSettled(task:Task){if(task.kind!=='repository-analysis')for(const participant of this.participants.values())participant.assertSettled(task);}
    async assertCompletion(task:Task,context:ToolContext){await this.observe(task,context);this.assertSettled(task);}
    pending(task:Task){try{this.assertSettled(task);return false;}catch(error){if(error instanceof SafeToolError)return true;throw error;}}
}

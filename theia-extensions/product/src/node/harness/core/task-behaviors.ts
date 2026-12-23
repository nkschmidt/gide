import { Action, Task, TaskState } from '../../../common/task-service';
export interface TaskOutcome { state:TaskState; error?:string; }
/** Installed task kinds own visibility and result requirements; the run loop only applies outcomes. */
export interface TaskBehavior {
    readonly id:string;
    readonly visibility:'user'|'system';
    readonly automaticTitle?:boolean;
    readonly workflows?:boolean;
    beforeModel?(task:Task,actions:()=>readonly Action[]):TaskOutcome|undefined;
    onMessage?(task:Task):TaskOutcome|undefined;
}
const conversation:TaskBehavior={id:'chat',visibility:'user',automaticTitle:true,workflows:true};
export class TaskBehaviors {
    private readonly entries=new Map<string,TaskBehavior>([['chat',conversation]]);
    register(behavior:TaskBehavior):void {if(!/^[a-z][a-z0-9-]{0,80}$/.test(behavior.id)||this.entries.has(behavior.id))throw new Error('Invalid or duplicate task behavior.');this.entries.set(behavior.id,behavior);}
    forTask(task:Task):TaskBehavior {const behavior=this.entries.get(task.kind||'chat');if(!behavior)throw new Error('This task kind is not installed.');return behavior;}
}

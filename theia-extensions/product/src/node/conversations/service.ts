import { ConversationCommand, ConversationService, interactionGuard } from '../../common/conversation-service';
import { TaskService } from '../../common/task-service';
import { realpath } from 'fs/promises';
/** Adapter from conversation commands to the existing state machine. No transport-specific permissions. */
export class TaskConversations implements ConversationService {
    constructor(private readonly tasks:TaskService){}
    list(project:string){return this.tasks.list(project);}
    create(project:string,requestId?:string){return this.tasks.create(project,undefined,requestId);}
    async open(project:string,taskId:string){const task=(await this.tasks.list(project)).find(item=>item.id===taskId);if(!task)throw new Error('Task not found in this project.');return task;}
    snapshot(taskId:string,executionId?:string,history?:import('../../common/task-service').TaskHistoryRequest){return this.tasks.snapshot(taskId,executionId,history);}
    followUps(taskId:string){return this.tasks.followUpOptions(taskId);}
    async dispatch(project:string,command:ConversationCommand):Promise<void>{
        if(!command||typeof command.taskId!=='string'||typeof command.executionId!=='string'||!command.operation)throw new Error('Invalid conversation command.');
        const snapshot=await this.tasks.snapshot(command.taskId,undefined,{limit:1}),task=snapshot.task;
        if(task.projectPath!==await realpath(project))throw new Error('This conversation belongs to another project.');
        if(command.operation.kind==='open-task'){await this.open(project,command.operation.taskId);return;}
        if(task.executionId!==command.executionId||task.closedAt!==undefined)throw new Error('This conversation execution is read-only.');
        const operation=command.operation;
        switch(operation.kind){
            case'message':return this.tasks.send(task.id,operation.text,operation.requestId,operation.origin);
            case'interaction':{const request=snapshot.interactions.find(item=>item.id===operation.id);if(!request||request.executionId!==task.executionId||request.state!=='pending'||interactionGuard(request)!==operation.guard)throw new Error('This request changed or was already answered. Refresh the conversation.');return this.tasks.respondInteraction(request.id,operation.response);}
            case'resume':return this.tasks.resume(task.id);
            case'cancel':return this.tasks.cancel(task.id);
            case'complete':return this.tasks.complete(task.id,operation.acceptanceRevision);
            case'workflow':return this.tasks.setWorkflow(task.id,operation.id);
            case'followup':await this.tasks.startFollowUp(task.id,operation.id,operation.requestId);return;
            case'read-files':return this.tasks.readFiles(task.id,operation.paths);
            default:throw new Error('Unsupported conversation command.');
        }
    }
}

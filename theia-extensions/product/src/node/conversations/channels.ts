import { ConversationDeliveryPolicy, DefaultConversationDeliveryPolicy, conversationNeedsAttention } from '../../common/conversation-delivery';
import { ConversationAdapter,ConversationService,ConversationDocument } from '../../common/conversation-service';
import { presentConversation } from '../../common/conversation-document';
export interface ConversationDeliveryFailure { taskId:string; error:unknown; }
/** Failures are reported after independent conversations have had a chance to deliver. */
export class ConversationDeliveryError extends Error {
    constructor(readonly failures:readonly ConversationDeliveryFailure[]) {
        super(`Delivery failed for ${failures.length} conversation(s). ${failures[0]?.error instanceof Error ? failures[0].error.message : 'Delivery will retry.'}`);
        this.name='ConversationDeliveryError';
    }
}
/** Channel supervision depends only on the conversation interface, never a concrete transport. */
export class ConversationPublisher {
    private readonly seen=new Map<string,string>();
    constructor(private readonly source:ConversationService,private readonly delivery:Readonly<ConversationDeliveryPolicy>=DefaultConversationDeliveryPolicy){if(!Number.isInteger(delivery.historyLimit)||delivery.historyLimit<1||delivery.historyLimit>100)throw Error('Invalid conversation delivery page size.');}
    async publish(project:string,adapter:ConversationAdapter,signal:AbortSignal):Promise<void>{
        const attention=(state:string)=>['awaiting_approval','waiting_input','waiting_review','waiting_workflow','failed','blocked','interrupted'].includes(state)?0:1;
        const tasks=(await this.source.list(project)).sort((a,b)=>attention(a.state)-attention(b.state)||b.updatedAt-a.updatedAt);
        const recent: {taskId:string;signature:string;document:ConversationDocument}[]=[],failures:ConversationDeliveryFailure[]=[];
        const attempt=async(taskId:string,operation:()=>Promise<void>):Promise<boolean>=>{
            try{signal.throwIfAborted();await operation();return true;}
            catch(error){signal.throwIfAborted();if(adapter.failureScope?.(error)==='channel')throw error;failures.push({taskId,error});return false;}
        };
        for(const task of tasks){
            signal.throwIfAborted();const signature=JSON.stringify(task);
            if(this.seen.get(task.id)===signature&&!['running','awaiting_approval','waiting_input','waiting_review'].includes(task.state))continue;
            await attempt(task.id,async()=>{
                const snapshot=await this.source.snapshot(task.id,undefined,{limit:this.delivery.historyLimit});
                const followUps=snapshot.task.workflow?.phase==='completed'&&!snapshot.task.closedAt?await this.source.followUps(task.id):[];
                const document=presentConversation(snapshot,followUps);
                if(conversationNeedsAttention(document))await adapter.publish(document,signal,{mode:'attention'});
                recent.push({taskId:task.id,signature,document});
            });
        }
        // Every current decision reaches its channel before any task's background transcript.
        for(const item of recent)if(await attempt(item.taskId,()=>adapter.publish(item.document,signal,{mode:'recent'})))this.seen.set(item.taskId,item.signature);
        if(failures.length)throw new ConversationDeliveryError(failures);
    }
}

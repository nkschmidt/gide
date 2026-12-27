import { ConversationDeliveryPolicy, DefaultConversationDeliveryPolicy, conversationNeedsAttention } from '../../common/conversation-delivery';
import { ConversationAdapter,ConversationService,ConversationDocument } from '../../common/conversation-service';
import { presentConversation } from '../../common/conversation-document';
/** Channel supervision depends only on the conversation interface, never a concrete transport. */
export class ConversationPublisher {
    private readonly seen=new Map<string,string>();
    constructor(private readonly source:ConversationService,private readonly delivery:Readonly<ConversationDeliveryPolicy>=DefaultConversationDeliveryPolicy){if(!Number.isInteger(delivery.historyLimit)||delivery.historyLimit<1||delivery.historyLimit>100)throw Error('Invalid conversation delivery page size.');}
    async publish(project:string,adapter:ConversationAdapter,signal:AbortSignal):Promise<void>{
        const attention=(state:string)=>['awaiting_approval','waiting_input','waiting_review','waiting_workflow','failed','blocked','interrupted'].includes(state)?0:1;
        const tasks=(await this.source.list(project)).sort((a,b)=>attention(a.state)-attention(b.state)||b.updatedAt-a.updatedAt);
        const recent: {taskId:string;signature:string;document:ConversationDocument}[]=[];
        for(const task of tasks){
            signal.throwIfAborted();const signature=JSON.stringify(task);
            if(this.seen.get(task.id)===signature&&!['running','awaiting_approval','waiting_input','waiting_review'].includes(task.state))continue;
            const snapshot=await this.source.snapshot(task.id,undefined,{limit:this.delivery.historyLimit});
            const followUps=snapshot.task.workflow?.phase==='completed'&&!snapshot.task.closedAt?await this.source.followUps(task.id):[];
            const document=presentConversation(snapshot,followUps);
            recent.push({taskId:task.id,signature,document});
            if(conversationNeedsAttention(document))await adapter.publish(document,signal,{mode:'attention'});
        }
        // Every current decision reaches its channel before any task's background transcript.
        for(const item of recent){signal.throwIfAborted();await adapter.publish(item.document,signal,{mode:'recent'});this.seen.set(item.taskId,item.signature);}
    }
}

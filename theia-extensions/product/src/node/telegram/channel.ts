import { orderConversationDelivery, conversationEntryNeedsAttention, conversationTranscriptEntries } from '../../common/conversation-delivery';
import { createHash,randomUUID } from 'crypto';
import { ConversationAction,ConversationAdapter,ConversationCommand,ConversationDocument,ConversationService,ConversationEntry,ConversationPublication,ConversationBlock } from '../../common/conversation-service';
import { presentConversation } from '../../common/conversation-document';
import { ConversationVoiceInput } from '../conversations/media';
import { LocalResourceLocks } from '../harness/core/resource-locks';
import { TelegramBinding,TelegramRepository } from './repository';
import { TelegramApi,TelegramMessage,TelegramUpdate,TelegramRateLimitError,TelegramMessageUnavailableError,TelegramApiError } from './api';
import { telegramEntry } from './render';
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
interface Delivery {hash:string;ids:number[];complete:boolean;at?:number;buttonsExpireAt?:number;decision?:string;}
interface Topic {taskId:string;threadId:number;name:string;}
type Button={kind:'command';command:ConversationCommand;threadId:number}|{kind:'pending';taskId:string;threadId:number;entryId?:string;details?:boolean}|{kind:'new'}|{kind:'tasks';page?:number}|{kind:'history';taskId:string;threadId:number;executionId?:string;before?:string};
const menu={keyboard:[[{text:'Tasks'},{text:'New task'}],[{text:'Pending actions'}]],resize_keyboard:true,is_persistent:true};
const escape=(text:string)=>text.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
/** Topic addressing, rendering, navigation and delivery receipts are adapter-owned. */
export class TelegramConversationAdapter implements ConversationAdapter {
    readonly id='telegram';private readonly locks=new LocalResourceLocks();private lastSend=0;
    constructor(readonly binding:TelegramBinding,private readonly repository:TelegramRepository,private readonly api:TelegramApi,private readonly conversations:ConversationService,private readonly voice:ConversationVoiceInput,private readonly intervalMs=1050){}
    failureScope(error:unknown):'channel'|'conversation'{return error instanceof TelegramRateLimitError?'channel':error instanceof TelegramApiError?error.scope:'conversation';}
    private async edit(method:'editMessageText'|'editMessageReplyMarkup',args:Record<string,unknown>,signal:AbortSignal):Promise<boolean>{
        try{await this.output(method,args,signal);return true;}
        catch(error){if(error instanceof TelegramMessageUnavailableError)return false;throw error;}
    }
    private async clearControls(id:number,signal:AbortSignal):Promise<void>{await this.edit('editMessageReplyMarkup',{message_id:id,reply_markup:{inline_keyboard:[]}},signal);}
    private clientId(){return this.id+':'+this.binding.id;}
    private current(){const value=this.repository.get(this.binding.project);if(!value?.enabled||value.revision!==this.binding.revision)throw Error('Telegram connection changed.');}
    private output<T>(method:string,args:Record<string,unknown>,signal:AbortSignal):Promise<T>{return this.locks.run([{key:'output',mode:'write'}],signal,async()=>{signal.throwIfAborted();const wait=Math.max(0,this.intervalMs-(Date.now()-this.lastSend));if(wait)await new Promise<void>((resolve,reject)=>{const abort=()=>{clearTimeout(timer);reject(signal.reason);};const timer=setTimeout(()=>{signal.removeEventListener('abort',abort);resolve();},wait);signal.addEventListener('abort',abort,{once:true});});signal.throwIfAborted();this.current();this.lastSend=Date.now();return this.api.call<T>(method,{chat_id:this.binding.userId,...args},signal);});}
    private async send(text:string,signal:AbortSignal,threadId?:number,buttons?:unknown):Promise<number>{const result=await this.output<{message_id:number}>('sendMessage',{text,parse_mode:'HTML',...(threadId?{message_thread_id:threadId}:{}),...(buttons?{reply_markup:buttons}:{})},signal);if(!Number.isSafeInteger(result.message_id))throw Error('Telegram returned an invalid message receipt.');return result.message_id;}
    private button(value:Button){return this.repository.callback(this.binding.id,this.binding.revision,value);}
    private async keyboard(document:ConversationDocument,actions:ConversationAction[],threadId:number,signal:AbortSignal){
        return{inline_keyboard:await Promise.all(actions.map(async action=>{
            const text=[...action.label].slice(0,60).join('');
            if(action.operation.kind==='open-task'){const task=await this.conversations.open(this.binding.project,action.operation.taskId),topic=await this.ensureTopic(task.id,task.title,signal);return[{text,url:'https://t.me/'+this.binding.botUsername+'/'+topic.threadId}];}
            return[{text,callback_data:this.button({kind:'command',threadId,command:{taskId:document.taskId,executionId:document.executionId,operation:action.operation.kind==='followup'?{...action.operation,requestId:randomUUID()}:action.operation}})}];
        }))};
    }
    private topic(taskId:string){return this.repository.state<Topic>(this.binding.id,'topic:'+taskId);}
    private async ensureTopic(taskId:string,title:string,signal:AbortSignal):Promise<Topic>{return this.locks.run([{key:'topic:'+taskId,mode:'write'}],signal,async()=>{let topic=this.topic(taskId);const name=[...title].slice(0,120).join('')||'New task';if(!topic){this.current();const created=await this.output<{message_thread_id:number}>('createForumTopic',{name},signal);if(!Number.isSafeInteger(created.message_thread_id))throw Error('Telegram returned an invalid task topic.');topic={taskId,threadId:created.message_thread_id,name};this.repository.put(this.binding.id,'topic:'+taskId,topic);this.repository.put(this.binding.id,'thread:'+topic.threadId,topic);}else if(topic.name!==name){await this.output('editForumTopic',{message_thread_id:topic.threadId,name},signal);topic={...topic,name};this.repository.put(this.binding.id,'topic:'+taskId,topic);}return topic;});}
    async publish(document:ConversationDocument,signal:AbortSignal,publication:ConversationPublication={mode:'recent'}):Promise<void>{return this.locks.run([{key:'publish:'+document.taskId,mode:'write'}],signal,()=>this.publishDocument(document,signal,publication.mode==='history'?{...publication,requestId:publication.requestId||randomUUID()}:publication));}
    private async publishDocument(document:ConversationDocument,signal:AbortSignal,publication:ConversationPublication):Promise<void>{
        const history=publication.mode==='history'?publication:undefined,attention=publication.mode==='attention';
        this.current();const topic=await this.ensureTopic(document.taskId,document.title,signal),historyKey='history-intro:'+document.taskId+':'+document.executionId;

        const controlsAnchor=document.entries.find(entry=>entry.kind==='error')?.id;
        if(publication.mode==='pending'){await this.publishWork(document,topic.threadId,signal,true);return;}
        if(!history)await this.publishWork(document,topic.threadId,signal);
        const visible=history?document.entries.map(entry=>({...entry,actions:[]})):conversationTranscriptEntries(document);
        const chronological:ConversationEntry[]=[...visible,...(!history?[{id:'task-controls',createdAt:this.binding.createdAt,role:'system' as const,kind:'interaction' as const,title:'Task',status:document.state,blocks:[],actions:document.actions}]:[])];
        const entries=attention?orderConversationDelivery(chronological.filter(conversationEntryNeedsAttention)):history?chronological:orderConversationDelivery(chronological);
        const controlKey='active-controls:'+document.taskId+':'+document.executionId;
        const currentControls=chronological.filter(entry=>entry.actions.length).map(entry=>entry.id);
        if(!history){
            const previous=this.repository.state<string[]>(this.binding.id,controlKey)||[];
            this.repository.put(this.binding.id,controlKey,[...new Set([...previous,...currentControls])]);
            for(const id of previous.filter(id=>!currentControls.includes(id))){const receipt=this.repository.state<Delivery>(this.binding.id,'delivery:'+document.taskId+':'+document.executionId+':'+id);if(receipt?.ids.length)await this.clearControls(receipt.ids[receipt.ids.length-1],signal);}
        }

        for(const entry of entries){signal.throwIfAborted();if(!history&&entry.kind==='message'&&entry.role==='user'&&entry.origin?.clientId===this.clientId()&&entry.origin.medium==='text')continue;const key=(history?'history-delivery:'+history.requestId+':':'delivery:')+document.taskId+':'+document.executionId+':'+entry.id,text=telegramEntry(entry),digest=hash({text,actions:entry.actions,...(entry.id==='task-controls'?{anchor:controlsAnchor}:{})}),saved=this.repository.state<Delivery>(this.binding.id,key);
            if(saved?.hash===digest&&saved.complete&&(!entry.actions.length||(saved.buttonsExpireAt||0)>Date.now()))continue;
            if(entry.id==='task-controls'&&!document.actions.length&&!saved?.ids.length)continue;
            const keyboard=await this.keyboard(document,entry.actions,topic.threadId,signal);let ids=saved?.ids||[];
            if(!ids.length&&!history&&entry.replaces)ids=this.repository.state<Delivery>(this.binding.id,'delivery:'+document.taskId+':'+document.executionId+':'+entry.replaces)?.ids||[];
            const resume=saved?.hash===digest&&!saved.complete;
            const relocate=entry.id==='task-controls'&&saved?.hash!==digest&&entry.actions.some(action=>action.operation.kind!=='cancel');
            let replace=relocate||ids.length!==text.length;
            if(!resume&&!replace&&ids.length)for(let i=0;i<text.length;i++){
                if(!await this.edit('editMessageText',{message_id:ids[i],text:text[i],parse_mode:'HTML',reply_markup:i===text.length-1?keyboard:{inline_keyboard:[]}},signal)){replace=true;break;}
            }
            if(!resume&&replace&&ids.length){await this.clearControls(ids[ids.length-1],signal);ids=[];this.repository.put(this.binding.id,key,{hash:digest,ids,complete:false});}
            if(resume||replace||!ids.length)for(let i=ids.length;i<text.length;i++){ids.push(await this.send(text[i],signal,topic.threadId,i===text.length-1?keyboard:undefined));this.repository.put(this.binding.id,key,{hash:digest,ids,complete:false,...(history?{at:Date.now()}:{})});}
            this.repository.put(this.binding.id,key,{hash:digest,ids,complete:true,...(history?{at:Date.now()}:{}),...(entry.actions.length?{buttonsExpireAt:Date.now()+86400000}:{})});
        }
        if(!history){
            this.repository.put(this.binding.id,controlKey,currentControls);
            if(!attention&&!this.repository.state(this.binding.id,historyKey)&&(document.history?.hasMore||document.entries.some(entry=>entry.createdAt<this.binding.createdAt))){
                await this.send('Latest messages are shown here. Earlier history is available separately.',signal,topic.threadId,{inline_keyboard:[[{text:'Load earlier messages',callback_data:this.button({kind:'history',taskId:document.taskId,threadId:topic.threadId,executionId:document.executionId,...(document.history?.nextBefore?{before:document.history.nextBefore}:{})})}]]});
                this.repository.put(this.binding.id,historyKey,true);
            }
        }
        if(history){
            const navigation=[];
            if(document.history?.hasMore&&document.history.nextBefore)navigation.push([{text:'Load earlier',callback_data:this.button({kind:'history',taskId:document.taskId,threadId:topic.threadId,executionId:document.executionId,before:document.history.nextBefore})}]);
            if(history.before)navigation.push([{text:'Latest messages',callback_data:this.button({kind:'history',taskId:document.taskId,threadId:topic.threadId,executionId:document.executionId})}]);
            if(navigation.length)await this.send('History',signal,topic.threadId,{inline_keyboard:navigation});
        }
    }
    private async publishWork(document:ConversationDocument,threadId:number,signal:AbortSignal,reopen=false):Promise<void>{
        const key='work:'+document.taskId,selectionKey='work-selection:'+document.taskId;
        const saved=this.repository.state<Delivery>(this.binding.id,key);
        if(!saved&&!document.work.pending.length&&!document.work.queue.length&&!reopen)return;
        const selection=this.repository.state<string>(this.binding.id,selectionKey);
        const index=Math.max(0,document.work.pending.findIndex(entry=>entry.id===selection));
        const selected=document.work.pending[index];
        const prose=(blocks:ConversationBlock[]):string=>blocks.filter(block=>block.importance!=='diagnostic'&&(block.kind==='text'||block.kind==='markdown')).map(block=>(block as {text:string}).text).join('\n\n');
        const summary=selected?[...prose(selected.blocks)].slice(0,320).join(''):'';
        const entry:ConversationEntry={id:'pending-work',createdAt:this.binding.createdAt,role:'system',kind:'interaction',title:selected?`Needs your attention · ${index+1}/${document.work.pending.length}`:'Pending actions',blocks:[
            ...(selected?[{kind:'text' as const,text:[selected.title,selected.target,selected.environment].filter((value):value is string=>!!value).map(value=>[...value].slice(0,80).join('')).join(' · ')},...(summary?[{kind:'text' as const,text:summary}]:[]),...(!selected.actions.length?[{kind:'text' as const,text:'Reply in this topic to answer.'}]:[])]:[{kind:'text' as const,text:'No pending actions.'}]),
            ...(document.work.queue.length?[{kind:'text' as const,text:`${document.work.queue.length} ${document.work.queue.length===1?'action':'actions'} queued.`}]:[])
        ],actions:selected?.actions||[]};
        const text=telegramEntry(entry).join('\n\n'),digest=hash({execution:document.executionId,text,actions:entry.actions,selection:selected?.id});
        const decision=selected?hash({execution:document.executionId,id:selected.id,actions:selected.actions}):undefined;
        // A new decision must be visible after the latest transcript, not edit an old queue notice in place.
        const relocate=!!decision&&saved?.decision!==decision;
        if(!reopen&&!relocate&&saved?.hash===digest&&saved.complete&&(saved.buttonsExpireAt||0)>Date.now())return;
        const keyboard=await this.keyboard(document,entry.actions,threadId,signal);
        if(selected){
            keyboard.inline_keyboard.unshift([{text:'View details',callback_data:this.button({kind:'pending',taskId:document.taskId,threadId,entryId:selected.id,details:true})}]);
            if(document.work.pending.length>1)keyboard.inline_keyboard.push([{text:'Previous',callback_data:this.button({kind:'pending',taskId:document.taskId,threadId,entryId:document.work.pending[(index+document.work.pending.length-1)%document.work.pending.length].id})},{text:'Next',callback_data:this.button({kind:'pending',taskId:document.taskId,threadId,entryId:document.work.pending[(index+1)%document.work.pending.length].id})}]);
        }
        keyboard.inline_keyboard.push([{text:'Pending actions',callback_data:this.button({kind:'pending',taskId:document.taskId,threadId})}]);
        let ids=saved?.ids||[];
        if((reopen||relocate)&&ids.length){
            await this.clearControls(ids[ids.length-1],signal);
            ids=[];this.repository.put(this.binding.id,key,{hash:digest,ids,complete:false,decision});
        }
        if(ids.length&&!await this.edit('editMessageText',{message_id:ids[0],text,parse_mode:'HTML',reply_markup:keyboard},signal)){ids=[];this.repository.put(this.binding.id,key,{hash:digest,ids,complete:false,decision});}
        if(!ids.length)ids=[await this.send(text,signal,threadId,keyboard)];
        this.repository.put(this.binding.id,key,{hash:digest,ids,complete:true,buttonsExpireAt:Date.now()+86400000,decision});
        this.repository.put(this.binding.id,selectionKey,selected?.id||'');
    }
    private async showPending(taskId:string,threadId:number,receivedThread:number|undefined,signal:AbortSignal,entryId?:string,details=false):Promise<void>{
        const topic=this.topic(taskId);
        if(!topic||topic.threadId!==threadId||receivedThread!==threadId)throw Error('This button belongs to another task topic.');
        await this.locks.run([{key:'publish:'+taskId,mode:'write'}],signal,async()=>{
            const snapshot=await this.conversations.snapshot(taskId,undefined,{limit:1});
            if(snapshot.task.projectPath!==this.binding.project)throw Error('This task belongs to another project.');
            const document=presentConversation(snapshot),selected=document.work.pending.find(entry=>entry.id===entryId);
            if(selected)this.repository.put(this.binding.id,'work-selection:'+taskId,selected.id);
            // Exact commands/scripts are shown in full, folded by the Telegram renderer. This is a read, never an approval.
            if(details&&selected)for(const text of telegramEntry({...selected,actions:[]}))await this.send(text,signal,threadId);
            await this.publishWork(document,threadId,signal,!entryId||details);
        });
    }
    private authorized(message:TelegramMessage|undefined,user:number|undefined){return user===Number(this.binding.userId)&&message?.chat.type==='private'&&message.chat.id===Number(this.binding.userId);}
    async receive(update:TelegramUpdate,signal:AbortSignal):Promise<void>{
        this.current();const callback=update.callback_query,message=callback?.message||update.message;
        if(!this.authorized(message,callback?.from.id||message?.from?.id))return;
        if(message&&message.date*1000<this.binding.createdAt-1000&&!callback)return;
        if(!this.repository.claim(this.binding.id,String(update.update_id))){const receipt=this.repository.state<{state:string}>(this.binding.id,'input:'+update.update_id);if(receipt?.state==='claimed'){await this.send('The IDE stopped while processing your previous input. Check this task before sending it again; it was not automatically repeated.',signal,message?.message_thread_id);this.repository.put(this.binding.id,'input:'+update.update_id,{state:'done',at:Date.now()});}return;}
        let dispatchStarted=false,retryInput=false;
        try{
            if(callback){let acknowledged=false;try{const button=this.repository.button<Button>(this.binding.id,this.binding.revision,callback.data||'');try{await this.api.call('answerCallbackQuery',{callback_query_id:callback.id},signal);}catch(error){if(!(error instanceof TelegramRateLimitError))throw error;}acknowledged=true;if(button.kind==='new')await this.newTask('telegram_new_'+update.update_id,signal);else if(button.kind==='tasks')await this.tasks(signal,button.page);else if(button.kind==='pending'){await this.showPending(button.taskId,button.threadId,message?.message_thread_id,signal,button.entryId,button.details);}else if(button.kind==='history'){const topic=this.topic(button.taskId);if(!topic||topic.threadId!==message?.message_thread_id||topic.threadId!==button.threadId)throw Error('This button belongs to another task topic.');const snapshot=await this.conversations.snapshot(button.taskId,button.executionId,{limit:20,before:button.before});if(snapshot.task.projectPath!==this.binding.project)throw Error('This task belongs to another project.');await this.publish(presentConversation(snapshot,await this.conversations.followUps(button.taskId)),signal,{mode:'history',before:button.before,requestId:'update-'+update.update_id});}else{const topic=this.topic(button.command.taskId);if(!topic||topic.threadId!==message?.message_thread_id||topic.threadId!==button.threadId)throw Error('This button belongs to another task topic.');this.current();dispatchStarted=true;await this.conversations.dispatch(this.binding.project,button.command);}}catch(error){if(error instanceof TelegramRateLimitError)throw error;const text=error instanceof Error?error.message:'This request is no longer available.';if(acknowledged)await this.send(escape(text),signal,message?.message_thread_id);else await this.api.call('answerCallbackQuery',{callback_query_id:callback.id,text:text.slice(0,180),show_alert:true},signal);}return;}
            if(!message)return;const text=message.text?.trim()||'';
            if(['/start','/tasks','Tasks'].includes(text)){await this.tasks(signal);return;}
            if(['/new','New task'].includes(text)){await this.newTask('telegram_new_'+update.update_id,signal);return;}
            const topic=message.message_thread_id&&this.repository.state<Topic>(this.binding.id,'thread:'+message.message_thread_id);
            if(!topic){await this.tasks(signal);return;}
            const snapshot=await this.conversations.snapshot(topic.taskId,undefined,{limit:text==='/history'?20:1});if(snapshot.task.projectPath!==this.binding.project)throw Error('This task belongs to another project.');const route={taskId:topic.taskId,executionId:snapshot.task.executionId!};
            if(['/pending','Pending actions'].includes(text)){await this.showPending(topic.taskId,topic.threadId,message.message_thread_id,signal);return;}
            if(text==='/history'){await this.publish(presentConversation(snapshot,await this.conversations.followUps(topic.taskId)),signal,{mode:'history',requestId:'update-'+update.update_id});return;}
            let operation:ConversationCommand['operation'];
            if(text==='/stop')operation={kind:'cancel'};else if(text==='/continue')operation={kind:'resume'};
            else {if(snapshot.task.closedAt!==undefined)throw Error('This task is complete and no longer accepts messages.');let content=text;if(message.voice){if(message.voice.duration>120||(message.voice.file_size||0)>4*1024*1024)throw Error('Voice messages support up to two minutes and 4 MB.');content=await this.voice.transcribe(await this.api.download(message.voice.file_id,signal),message.voice.mime_type||'audio/ogg',signal);}if(!content)return;operation={kind:'message',text:content,requestId:'telegram_'+message.chat.id+'_'+message.message_id,origin:{clientId:this.clientId(),eventId:String(message.message_id),medium:message.voice?'audio':'text'}};}
            this.current();dispatchStarted=true;await this.conversations.dispatch(this.binding.project,{...route,operation});
        }catch(error){if(error instanceof TelegramRateLimitError&&!dispatchStarted){retryInput=true;this.repository.releaseClaim(this.binding.id,String(update.update_id));throw error;}await this.send(escape(error instanceof Error?error.message:'Telegram input could not be processed.'),signal,message?.message_thread_id);}
        finally{if(!signal.aborted&&!retryInput)this.repository.put(this.binding.id,'input:'+update.update_id,{state:'done',at:Date.now()});}
    }
    private async newTask(requestId:string,signal:AbortSignal){const task=await this.conversations.create(this.binding.project,requestId),topic=await this.ensureTopic(task.id,task.title,signal);await this.send('Describe this task here with text or a voice message. Replies and approvals stay in this topic.',signal,topic.threadId);await this.send('Task created.',signal,undefined,{inline_keyboard:[[{text:'Open task',url:'https://t.me/'+this.binding.botUsername+'/'+topic.threadId}]]});}
    private async tasks(signal:AbortSignal,page=0){
        const tasks=(await this.conversations.list(this.binding.project)).sort((a,b)=>b.updatedAt-a.updatedAt);
        page=Math.max(0,Math.min(Math.floor(page),Math.max(0,Math.ceil(tasks.length/10)-1)));
        await this.send('Tasks · choose a topic below, or create a new task.',signal,undefined,menu);
        const buttons=[];
        for(const task of tasks.slice(page*10,page*10+10)){
            const existed=this.topic(task.id),topic=await this.ensureTopic(task.id,task.title,signal);
            if(!existed)await this.send('This topic belongs to '+escape(task.title)+'. Open its saved conversation with the button below.',signal,topic.threadId,{inline_keyboard:[[{text:'Load history',callback_data:this.button({kind:'history',taskId:task.id,threadId:topic.threadId})}]]});
            buttons.push([{text:[...task.title].slice(0,55).join('')+(task.closedAt?' ✓':''),url:'https://t.me/'+this.binding.botUsername+'/'+topic.threadId}]);
        }
        const navigation=[];
        if(page>0)navigation.push({text:'Previous',callback_data:this.button({kind:'tasks',page:page-1})});
        if((page+1)*10<tasks.length)navigation.push({text:'Next',callback_data:this.button({kind:'tasks',page:page+1})});
        if(navigation.length)buttons.push(navigation);
        buttons.push([{text:'New task',callback_data:this.button({kind:'new'})}]);
        await this.send('Your project tasks · page '+(page+1),signal,undefined,{inline_keyboard:buttons});
    }
}

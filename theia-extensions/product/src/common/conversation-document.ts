import { TaskContinuationOption } from './task-continuation';
import { ConversationAction, ConversationBlock, ConversationDocument, ConversationEntry, interactionGuard } from './conversation-service';
import { InteractionRequest } from './interaction';
import { TaskSnapshot, toolOperation, isTaskClosed, acceptanceUnresolved } from './task-service';
import { buildTaskTimeline, summarizeReads } from './task-timeline';
export const conversationStateLabel=(state:string)=>({idle:'Draft',waiting_input:'Waiting for answer',waiting_review:'Needs review',waiting_workflow:'Choose next workflow',blocked:'Blocked',running:'Working',awaiting_approval:'Needs approval',completed:'Completed',failed:'Stopped with an error',cancelled:'Cancelled',interrupted:'Interrupted',requested:'Queued',preparing:'Preparing',succeeded:'Completed',denied:'Denied'}[state]||state);
export const conversationActionStatus=(action:import('./task-service').Action):string=>action.state==='running'?'Running':conversationStateLabel(action.outcome?.status||action.state);
const code=(text:unknown):ConversationBlock=>({kind:'code',language:'json',text:typeof text==='string'?text:JSON.stringify(text,null,2)});
export function conversationInteraction(request:InteractionRequest):ConversationEntry {
    const actions:ConversationAction[]=[];
    const add=(id:string,label:string,response:import('./interaction').InteractionResponse,style:ConversationAction['style']='primary')=>actions.push({id,label,style,operation:{kind:'interaction',id:request.id,guard:interactionGuard(request),response}});
    if(request.state==='pending') {
        if(request.question) for(const option of request.question.options)add(option.id,option.label,{optionId:option.id});
        else if(request.kind==='tool_proposal'){add('save','Approve tool',{save:true});add('reject','Reject',{save:false},'secondary');}
        else{add('approve',request.kind==='workflow_tools'?'Enable and continue':'Approve and continue',{approved:true});if(request.kind!=='workflow_approval')add('deny',request.kind==='workflow_tools'?'Keep current tools':'Deny',{approved:false},'secondary');}
    }
    const blocks:ConversationBlock[]=[];
    if(request.question){blocks.push({kind:'markdown',text:request.question.question});for(const option of request.question.options)if(option.description)blocks.push({kind:'text',text:option.label+' — '+option.description});}
    if(request.toolAccess)blocks.push({kind:'markdown',text:request.toolAccess.reason},{kind:'details',title:'Requested step tools',blocks:request.toolAccess.tools.map(tool=>({kind:'text',text:tool.label+' — '+tool.description}))});
    if(request.tool)blocks.push({kind:'details',title:'Proposed tool definition',blocks:[code(request.tool)]});
    if(request.kind==='workflow_decision'&&request.review){blocks.push({kind:'markdown',text:String(request.review.title||'')},{kind:'markdown',text:String(request.review.summary||'')});if(Array.isArray(request.review.artifacts)&&request.review.artifacts.length)blocks.push({kind:'details',title:'Decision artifacts',blocks:request.review.artifacts.map((artifact:unknown)=>code(artifact))});}
    else if(request.review)blocks.push({kind:'details',title:'Review details',blocks:[code(request.review)]});
    return{id:'interaction:'+request.id,createdAt:request.createdAt,role:'system',kind:'interaction',title:({question:'Question',workflow_selection:'Choose how to proceed',workflow_tools:'Enable tools for this step',workflow_approval:'Review result',workflow_decision:'Review step decision',action_approval:'Approve action',tool_proposal:'Proposed tool'})[request.kind],status:request.state,blocks,actions};
}
/** Cached pages cannot keep controls active after the authoritative pending set changes. */
export const conversationPending=(snapshot:TaskSnapshot,request:InteractionRequest):boolean=>request.state==='pending'&&(!snapshot.pendingInteractionIds||snapshot.pendingInteractionIds.includes(request.id));
/** Pure shared projection. No HTML, Telegram syntax, credentials or channel state. */
export function presentConversation(snapshot:TaskSnapshot,followUps:TaskContinuationOption[]=[]):ConversationDocument {
    const task=snapshot.task,closed=isTaskClosed(task),historical=snapshot.currentExecutionId!==undefined?task.executionId!==snapshot.currentExecutionId:!!snapshot.execution&&snapshot.execution.id!==task.executionId;
    const entries:ConversationEntry[]=[], queuedEntryIds:string[]=[];
    const pendingCurrent=(request:InteractionRequest)=>conversationPending(snapshot,request);
    const queued=(action:import('./task-service').Action)=>action.state==='requested'&&(!snapshot.queuedActionIds||snapshot.queuedActionIds.includes(action.id));
    for(const entry of buildTaskTimeline(snapshot.messages.filter(message=>!message.providerOnly),snapshot.actions,snapshot.interactions)) {
        if(entry.kind==='message'){const m=entry.message;entries.push({...(m.origin?{origin:m.origin}:{}),id:'message:'+m.id,createdAt:m.createdAt,role:m.role==='user'?'user':'assistant',kind:'message',title:m.role==='user'?'You':'Assistant',blocks:[{kind:m.role==='user'?'text':'markdown',text:m.text}],actions:[],...(m.role==='assistant'&&m.runId?{replaces:'preview:'+m.runId}:{})});continue;}
        if(entry.kind==='interaction'){const card=conversationInteraction(entry.request);if(entry.request.state==='pending'&&!pendingCurrent(entry.request)){card.actions=[];card.status='Closed';}if(entry.request.kind==='workflow_approval'&&(task.state==='running'||task.workflow?.phase!=='review'||entry.request.workflowRunId!==task.workflow?.instanceId||task.workflow?.discussion||task.workflow?.waitingFor!==entry.request.id||task.workflow?.pending?.revision!==entry.request.revision))card.actions=[];entries.push(card);continue;}
        const actions=entry.kind==='reads'?entry.actions:[entry.action];const action=actions[0];
        if(actions.every(queued))queuedEntryIds.push('action:'+action.id);
        const working=actions.find(item=>item.state==='running')||actions.find(item=>item.state==='preparing')||actions.find(item=>item.state==='requested');
        const activity=actions.find(item=>['preparing','running'].includes(item.state)&&item.activity)?.activity;
        if(['workflow_ready','workflow_report','workflow_revise','workflow_route'].includes(toolOperation(action)))continue;
        const pending=snapshot.interactions.find(request=>request.actionId===action.id&&request.kind==='action_approval'&&pendingCurrent(request));
        const approvals=snapshot.interactions.filter(request=>actions.some(item=>item.id===request.actionId)&&request.kind==='action_approval'&&pendingCurrent(request));
        const controls:ConversationAction[]=[...(action.controls||[]),...approvals.flatMap(request=>[{id:'approve:'+request.id,label:approvals.length>1?'Approve '+request.actionId:'Approve and run',style:'primary' as const,operation:{kind:'interaction' as const,id:request.id,guard:interactionGuard(request),response:{approved:true}}},{id:'deny:'+request.id,label:'Deny',style:'secondary' as const,operation:{kind:'interaction' as const,id:request.id,guard:interactionGuard(request),response:{approved:false}}}])];
        const blocks:ConversationBlock[]=[];
        if(entry.kind==='reads')for(const read of actions.flatMap(summarizeReads))blocks.push({kind:'text',text:read.path+' · '+read.status+(read.error?' · '+read.error:'')});
        else {
            const review=pending?.review||action.review;
            if(review?.assessment&&typeof review.assessment==='object')blocks.push({kind:'text',text:String((review.assessment as {summary?:string}).summary||''),...(!pending?{importance:'diagnostic' as const}:{})});
            if(Array.isArray(review?.approvalReasons))for(const reason of review.approvalReasons as {message:string}[])blocks.push({kind:'text',text:reason.message,...(!pending?{importance:'diagnostic' as const}:{})});
            if(pending&&typeof review?.warning==='string')blocks.push({kind:'text',text:review.warning});
            if(action.content)blocks.push(...action.content);
            else {blocks.push({kind:'details',title:'Arguments',blocks:[code(action.presentation?.args||action.args)]});if(action.result&&!action.presentation?.omitResult)blocks.push({kind:'details',title:'Result',blocks:[code(action.result)]});}
            if(review)blocks.push({kind:'details',importance:'diagnostic',title:'Execution review',blocks:[code(review)]});
        }
        const contains=(values:ConversationBlock[],text:string):boolean=>values.some(block=>block.kind==='details'?contains(block.blocks,text):block.kind!=='checklist'&&block.text===text);
        for(const item of actions)if(item.error&&!contains(blocks,item.error))blocks.push({kind:'text',text:item.error});
        entries.push({id:'action:'+action.id,createdAt:action.createdAt,role:'system',kind:'tool',title:entry.kind==='reads'?`Read ${actions.flatMap(summarizeReads).length} files`:action.tool+(action.method?'.'+action.method:''),...(typeof action.args.repository==='string'?{target:action.args.repository}:{}),...(action.environment?.name?{environment:action.environment.name}:{}),...(activity?{activity}:{}),status:actions.every(item=>item.state==='requested'&&!queued(item))?'No longer queued':action.state==='awaiting_approval'&&!pending&&snapshot.pendingInteractionIds!==undefined?'Closed':entry.kind==='reads'?(approvals.length?'Needs approval':working?conversationActionStatus(working):actions.flatMap(summarizeReads).some(item=>['failed','denied','cancelled'].includes(item.status))?'Has errors':'Completed'):conversationActionStatus(action),blocks,actions:controls});
    }
    if(snapshot.response?.text)entries.push({id:'preview:'+snapshot.response.runId,createdAt:snapshot.response.startedAt,role:'assistant',kind:'preview',title:'Assistant',status:snapshot.response.state,blocks:[{kind:'markdown',text:snapshot.response.text}],actions:[]});
    const workflow=task.workflow;
    if(workflow){const step=workflow.steps[workflow.index];entries.push({id:'workflow:'+workflow.instanceId,createdAt:task.updatedAt,role:'system',kind:'workflow',title:step?`${workflow.name} · ${workflow.index+1}/${workflow.steps.length} · ${step.title}`:workflow.name,status:conversationStateLabel(workflow.phase),blocks:task.acceptance?.criteria.length?[{kind:'details',title:'Acceptance',blocks:task.acceptance.criteria.map(item=>({kind:'text',text:item.text+' · '+item.status+(item.evidence?.freshness==='stale'?' · Evidence needs revalidation':'')+(item.explanation?' · '+item.explanation:'')}))}]:[],actions:[]});}
    const latest=snapshot.runs[snapshot.runs.length-1];
    if(latest?.error)entries.push({id:'error:'+latest.id,createdAt:latest.updatedAt,role:'system',kind:'error',title:snapshot.providerName||'Task',blocks:[...new Set([latest.error,...(latest.providerProblem?[latest.providerProblem.message]:[])])].map(text=>({kind:'text' as const,text})),actions:[]});
    const controls:ConversationAction[]=[];
    if(!closed&&!historical){
        if(['failed','cancelled','interrupted','blocked'].includes(task.state)||task.state==='idle'&&workflow?.phase==='active')controls.push({id:'resume',label:'Continue',style:'primary',operation:{kind:'resume'}});
        if(['running','awaiting_approval','waiting_input','waiting_review'].includes(task.state))controls.push({id:'cancel',label:'Stop',style:'secondary',operation:{kind:'cancel'}});
        if(workflow?.phase==='completed') {for(const next of followUps)controls.push({id:'followup:'+next.id,label:next.kind==='conversation'?next.name:'Continue: '+next.name,style:'secondary',operation:{kind:'followup',id:next.id,requestId:''}});controls.push({id:'complete',label:task.acceptance?.criteria.some(acceptanceUnresolved)?'Complete with remaining items':'Complete task',style:'secondary',operation:{kind:'complete',acceptanceRevision:task.acceptance?.revision}});}
    }
    if(closed||historical)for(const entry of entries)entry.actions=entry.actions.filter(action=>action.operation.kind==='open-task');
    const waiting = new Set(snapshot.interactions.filter(pendingCurrent).filter(request=>request.kind!=='workflow_approval'||entries.some(entry=>entry.id==='interaction:'+request.id&&entry.actions.length)).map(request=>'interaction:'+request.id));
    const work:ConversationDocument['work']=closed||historical?{pending:[],queue:[],queuedEntryIds:[]}:{
        pending:entries.filter(entry=>waiting.has(entry.id)||entry.actions.some(action=>action.operation.kind==='interaction')),
        queue:snapshot.actions.filter(queued).map(action=>({id:'action:'+action.id,title:action.tool+(action.method?'.'+action.method:''),...(typeof action.args.repository==='string'?{target:action.args.repository}:{}),...(action.environment?.name?{environment:action.environment.name}:{})})),
        queuedEntryIds
    };
    return{work,...(snapshot.history?{history:snapshot.history}:{}),taskId:task.id,executionId:snapshot.execution?.id||task.executionId!,title:task.title,state:conversationStateLabel(task.state),readOnly:closed||historical,entries,actions:controls};
}

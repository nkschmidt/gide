const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs/promises');const os=require('node:os');const path=require('node:path');
const {TaskConversations}=require('../lib/node/conversations/service');
const {presentConversation,conversationInteraction}=require('../lib/common/conversation-document');
const {interactionGuard}=require('../lib/common/conversation-service');
const {ConversationPublisher}=require('../lib/node/conversations/channels');
const snapshot=()=>({task:{id:'task',projectPath:'/project',executionId:'execution',title:'Task',state:'idle',createdAt:1,updatedAt:2},messages:[],actions:[],interactions:[],runs:[]});
const question=()=>({id:'question',taskId:'task',executionId:'execution',kind:'question',state:'pending',createdAt:2,question:{question:'Which environment?',options:[{id:'dev',label:'Development',description:'Use local services.'}]}});
test('all user interaction kinds project semantic controls with stale-request guards',()=>{
 for(const kind of ['question','workflow_selection','workflow_tools','workflow_approval','workflow_decision','action_approval','tool_proposal']){
 const request={...question(),kind};if(!['question','workflow_selection'].includes(kind))delete request.question;
 if(kind==='workflow_tools')request.toolAccess={reason:'Run verification',stepTitle:'Verify',tools:[{id:'shell.run',label:'Shell',description:'Exact script approval',revision:'x'}]};
 if(kind==='tool_proposal')request.tool={id:'custom',methods:[]};
 const entry=conversationInteraction(request);assert.ok(entry.actions.length);for(const action of entry.actions){assert.equal(action.operation.id,request.id);assert.equal(action.operation.guard,interactionGuard(request));}
 request.state='answered';assert.equal(conversationInteraction(request).actions.length,0);
 }
});
test('shared document preserves messages, review arguments, errors, previews and execution controls',()=>{
 const s=snapshot();s.task.state='awaiting_approval';s.messages=[{id:'u',role:'user',text:'Task request',createdAt:1},{id:'private',role:'assistant',providerOnly:true,text:'provider-only',createdAt:2}];
 s.actions=[{id:'a',tool:'shell',method:'run',state:'awaiting_approval',createdAt:3,args:{script:'npm test'},review:{assessment:{summary:'Local tests'},approvalReasons:[{message:'Confirmation required'}]},prepared:{secret:'must never render'}}];
 s.interactions=[{...question(),id:'approve',kind:'action_approval',question:undefined,actionId:'a'}];s.response={runId:'run',text:'Partial response',startedAt:4,state:'streaming'};
 const doc=presentConversation(s);assert.ok(!JSON.stringify(doc).includes('provider-only'));assert.ok(!JSON.stringify(doc).includes('must never render'));assert.ok(JSON.stringify(doc).includes('npm test'));assert.ok(doc.entries.find(e=>e.id==='action:a').actions.length===2);assert.equal(doc.entries.at(-1).id,'preview:run');assert.equal(doc.actions[0].operation.kind,'cancel');
 s.messages.push({id:'answer',role:'assistant',text:'Done',runId:'run',createdAt:5});assert.equal(presentConversation(s).entries.find(e=>e.id==='message:answer').replaces,'preview:run');
});
test('closed and historical conversations expose no interactive controls',()=>{
 const s=snapshot();s.interactions=[question()];s.task.closedAt=3;let doc=presentConversation(s);assert.equal(doc.readOnly,true);assert.ok(doc.entries.every(e=>!e.actions.length));assert.equal(doc.actions.length,0);
 delete s.task.closedAt;s.execution={id:'older'};doc=presentConversation(s);assert.equal(doc.readOnly,true);assert.ok(doc.entries.every(e=>!e.actions.length));
});
test('related-task navigation remains read-only in archived conversations and cannot cross projects',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'gide-task-navigation-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const s=snapshot();s.task.projectPath=await fs.realpath(root);s.task.closedAt=3;
 const control={id:'open-child',label:'Open task',operation:{kind:'open-task',taskId:'child'}};
 s.actions=[{id:'created',tool:'tasks',method:'create',state:'succeeded',createdAt:2,args:{},controls:[control,{id:'unsafe',label:'Continue',operation:{kind:'resume'}}]}];
 const doc=presentConversation(s);assert.equal(doc.readOnly,true);assert.deepEqual(doc.entries.find(entry=>entry.id==='action:created').actions,[control]);
 const child={...s.task,id:'child'},port=new TaskConversations({snapshot:async()=>s,list:async project=>project===root?[child]:[]});
 assert.equal((await port.open(root,'child')).id,'child');await assert.rejects(port.open(root,'foreign'),/not found/);
 await port.dispatch(root,{taskId:s.task.id,executionId:'archived',operation:control.operation});
 await assert.rejects(port.dispatch(root,{taskId:s.task.id,executionId:'archived',operation:{kind:'open-task',taskId:'foreign'}}),/not found/);
 await assert.rejects(port.dispatch(os.tmpdir(),{taskId:s.task.id,executionId:'archived',operation:control.operation}),/another project/);
 assert.equal(s.task.closedAt,3);assert.equal(s.task.state,'idle');
});
test('workflow controls and review approval follow the current revision rather than past reports',()=>{
 const s=snapshot();s.task.workflow={id:'development',instanceId:'w',name:'Development',phase:'completed',steps:[],index:0};let doc=presentConversation(s,[{id:'review',name:'Code Review'}]);assert.deepEqual(doc.actions.map(a=>a.label),['Continue: Code Review','Complete task']);
 s.interactions=[{...question(),question:undefined,kind:'workflow_approval',workflowRunId:'w',revision:2}];assert.equal(presentConversation(s).entries[0].actions.length,0);
 Object.assign(s.task.workflow,{phase:'review',waitingFor:'question',pending:{revision:2}});assert.equal(presentConversation(s).entries[0].actions.length,1);
 s.task.workflow.discussion=true;assert.equal(presentConversation(s).entries[0].actions.length,0);
});
test('conversation input validates project, execution, terminal state and current approval before delegating',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'gide-conversation-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));const s=snapshot();s.task.projectPath=await fs.realpath(root);s.interactions=[question()];const calls=[];
 const service=new TaskConversations({snapshot:async()=>s,respondInteraction:async(...args)=>calls.push(args),send:async(...args)=>calls.push(args),create:async(...args)=>args});
 const command={taskId:'task',executionId:'execution',operation:{kind:'interaction',id:'question',guard:interactionGuard(s.interactions[0]),response:{optionId:'dev'}}};
 await service.dispatch(root,command);assert.deepEqual(calls[0],['question',{optionId:'dev'}]);
 s.interactions[0].state='answered';await assert.rejects(service.dispatch(root,command),/already answered/);s.interactions[0].state='pending';s.interactions[0].revision=4;await assert.rejects(service.dispatch(root,command),/changed/);
 await assert.rejects(service.dispatch(root,{...command,executionId:'old'}),/read-only/);s.task.closedAt=4;await assert.rejects(service.dispatch(root,command),/read-only/);delete s.task.closedAt;
 await assert.rejects(service.dispatch(os.tmpdir(),command),/another project/);assert.equal(calls.length,1);
 assert.deepEqual(await service.create(root,'input-42'),[root,undefined,'input-42']);
});
test('publisher skips unchanged inactive tasks but refreshes running previews without choosing model actions',async()=>{
 const s=snapshot(),published=[];let reads=0;const source={list:async()=>[s.task],snapshot:async()=>{reads++;return s;},followUps:async()=>[]};const adapter={publish:async doc=>published.push(doc)};const publisher=new ConversationPublisher(source),signal=new AbortController().signal;
 await publisher.publish('/project',adapter,signal);await publisher.publish('/project',adapter,signal);assert.equal(reads,1);s.task.state='running';s.response={runId:'r',startedAt:2,state:'streaming',text:'Now'};await publisher.publish('/project',adapter,signal);s.response.text='Now more';await publisher.publish('/project',adapter,signal);assert.equal(published.at(-1).entries.at(-1).blocks[0].text,'Now more');
});
test('real engine keeps Ask approvals, Deny results, message deduplication and immutable execution history behind the conversation port',async t=>{
 const {TaskRuntime}=require('../lib/node/harness/core/runtime'),{SqliteStore}=require('../lib/node/harness/storage/sqlite-store'),{ToolRegistry}=require('../lib/node/harness/core/contracts'),{ModelProviderRegistry}=require('../lib/node/harness/core/model-providers'),{ReadFilesExecutor,DefaultPolicy,OutputSizeLimit}=require('../lib/node/harness/modules/file-tools'),{scriptedProvider}=require('./scripted-provider.cjs');
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'gide-real-conversation-')),project=await fs.realpath(root);await fs.mkdir(path.join(root,'repositories','sample'),{recursive:true});await fs.writeFile(path.join(root,'repositories','sample','README.md'),'Private fixture content');await fs.writeFile(path.join(root,'project.theia-workspace'),JSON.stringify({governedRepositories:[{id:'sample',path:'repositories/sample'}]}));
 const store=new SqliteStore(path.join(root,'tasks.sqlite')),tools=new ToolRegistry(),reader=new ReadFilesExecutor();reader.access.categories[0].defaultDecision='ask';tools.register(reader);
 let calls=0;const runtime=new TaskRuntime(store,new ModelProviderRegistry([scriptedProvider({id:'test',respond:async()=>++calls===1?{text:'Read description',calls:[{id:'read',tool:'files_read',args:{paths:['repositories/sample/README.md']}}]}:{text:'Done',calls:[]}})]),tools,new DefaultPolicy(),new OutputSizeLimit());
 t.after(async()=>{runtime.shutdown();await new Promise(r=>setTimeout(r,20));store.close();await fs.rm(root,{recursive:true,force:true});});
 const source={create:async(...a)=>runtime.create(...a),snapshot:async(...a)=>runtime.snapshot(...a),send:async(...a)=>runtime.send(...a),respondInteraction:async(...a)=>runtime.respondInteraction(...a)};const port=new TaskConversations(source),task=await port.create(project,'new-input');assert.equal((await port.create(project,'new-input')).id,task.id);await assert.rejects(port.create(project,'../bad'),/Invalid task creation/);
 const message={taskId:task.id,executionId:task.executionId,operation:{kind:'message',text:'Inspect this project',requestId:'same-input',origin:{clientId:'client:test',eventId:'input-1',medium:'text'}}};await port.dispatch(project,message);await port.dispatch(project,message);
 for(let n=0;n<150&&runtime.snapshot(task.id).task.state!=='awaiting_approval';n++)await new Promise(r=>setTimeout(r,10));
 let s=runtime.snapshot(task.id);assert.equal(s.task.state,'awaiting_approval');assert.equal(s.runs.length,1);assert.deepEqual(s.messages[0].origin,message.operation.origin);assert.deepEqual(presentConversation(s).entries.find(e=>e.role==='user').origin,message.operation.origin);const reopened=new SqliteStore(path.join(root,'tasks.sqlite'));assert.deepEqual(reopened.messages(task.id).find(m=>m.role==='user').origin,message.operation.origin);reopened.close();const request=s.interactions.find(i=>i.kind==='action_approval');assert.ok(request);assert.ok(!JSON.stringify(presentConversation(s)).includes('Private fixture content'));
 const deny={taskId:task.id,executionId:task.executionId,operation:{kind:'interaction',id:request.id,guard:interactionGuard(request),response:{approved:false}}};await port.dispatch(project,deny);
 for(let n=0;n<150&&runtime.snapshot(task.id).task.state!=='completed';n++)await new Promise(r=>setTimeout(r,10));s=runtime.snapshot(task.id);assert.equal(s.actions[0].state,'denied');await assert.rejects(port.dispatch(project,deny),/already answered/);assert.equal(s.messages.filter(m=>m.role==='user').length,1);
 store.beginExecution(task.id,{providerId:'test',state:'idle',draft:'',completion:'manual'},{requestKey:'next',trigger:'manual'});const archived=runtime.snapshot(task.id,task.executionId);assert.notEqual(archived.currentExecutionId,task.executionId);assert.equal(presentConversation(archived).readOnly,true);await assert.rejects(port.dispatch(project,message),/read-only/);
});
test('publisher notices terminal transitions even when timestamps have the same millisecond value',async()=>{
 const s=snapshot(),states=[];s.task.state='running';const publisher=new ConversationPublisher({list:async()=>[s.task],snapshot:async()=>s,followUps:async()=>[]}),adapter={publish:async doc=>states.push(doc.state)},signal=new AbortController().signal;await publisher.publish('/project',adapter,signal);s.task.state='completed';await publisher.publish('/project',adapter,signal);assert.deepEqual(states,['Working','Completed']);
});
test('IDE adapter renders the shared semantic content with approval buttons outside tool disclosure',()=>{
 const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),{ConversationCard}=require('../lib/browser/conversation-entry');const entry={id:'a',kind:'tool',title:'Shell',target:'backend',environment:'Development',status:'Needs approval',blocks:[{kind:'details',title:'Script',blocks:[{kind:'code',language:'bash',text:'npm test'}]}],actions:[{id:'approve',label:'Approve and run',style:'primary',operation:{kind:'interaction',id:'a',guard:'g',response:{approved:true}}}]};
 const html=renderToStaticMarkup(React.createElement(ConversationCard,{entry,busy:false,onAction:()=>{},onLink:()=>{}}));assert.match(html,/npm test/);assert.match(html,/Development/);assert.match(html,/backend/);assert.ok(html.indexOf('Approve and run')>html.lastIndexOf('</details>'));assert.equal((html.match(/<button/g)||[]).length,1);
});
test('free-text question answers retain generic client provenance without putting it into model wire input',async t=>{
 const {TaskRuntime}=require('../lib/node/harness/core/runtime'),{SqliteStore}=require('../lib/node/harness/storage/sqlite-store'),{ToolRegistry}=require('../lib/node/harness/core/contracts'),{ModelProviderRegistry}=require('../lib/node/harness/core/model-providers'),{DefaultPolicy,OutputSizeLimit}=require('../lib/node/harness/modules/file-tools'),{AskUserTool}=require('../lib/node/harness/modules/question-tool'),{modelInput}=require('../lib/node/harness/core/model-input'),{scriptedProvider}=require('./scripted-provider.cjs');
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'gide-origin-question-')),project=await fs.realpath(root),store=new SqliteStore(path.join(root,'tasks.sqlite')),tools=new ToolRegistry();tools.register(new AskUserTool());let calls=0;
 const runtime=new TaskRuntime(store,new ModelProviderRegistry([scriptedProvider({id:'question-fixture',respond:async()=>++calls===1?{text:'',calls:[{id:'q',tool:'ask_user',args:{question:'Which service?',options:[]}}]}:{text:'Answer received',calls:[]}})]),tools,new DefaultPolicy(),new OutputSizeLimit());t.after(async()=>{runtime.shutdown();await new Promise(r=>setTimeout(r,20));store.close();await fs.rm(root,{recursive:true,force:true});});const task=runtime.create(project),origin={clientId:'client:remote',eventId:'message-2',medium:'text'};
 assert.throws(()=>runtime.send(task.id,'Start','invalid',{...origin,medium:'invalid'}),/Invalid message origin/);assert.equal(runtime.snapshot(task.id).messages.length,0);runtime.send(task.id,'Inspect service','start');
 for(let n=0;n<150&&runtime.snapshot(task.id).task.state!=='waiting_input';n++)await new Promise(r=>setTimeout(r,10));assert.equal(runtime.snapshot(task.id).task.state,'waiting_input');
 const port=new TaskConversations({snapshot:async(...a)=>runtime.snapshot(...a),send:async(...a)=>runtime.send(...a)});await port.dispatch(project,{taskId:task.id,executionId:task.executionId,operation:{kind:'message',text:'API service',requestId:'answer',origin}});origin.eventId='mutated-after-send';
 for(let n=0;n<150&&runtime.snapshot(task.id).task.state!=='completed';n++)await new Promise(r=>setTimeout(r,10));const snapshot=runtime.snapshot(task.id),answer=snapshot.messages.find(m=>m.text==='API service');assert.deepEqual(answer.origin,{clientId:'client:remote',eventId:'message-2',medium:'text'});assert.equal(snapshot.interactions[0].state,'answered');assert.equal(presentConversation(snapshot).entries.find(e=>e.id==='message:'+answer.id).origin.eventId,'message-2');assert.ok(!JSON.stringify(modelInput(snapshot.messages)).includes('client:remote'));
});
test('provider failure text is shown once when run and structured problem carry the same diagnostic',()=>{
 const s=snapshot();s.task.state='failed';s.runs=[{id:'failed',error:'The provider response was incomplete.',providerProblem:{message:'The provider response was incomplete.'},updatedAt:2}];const doc=presentConversation(s),entry=doc.entries.find(e=>e.kind==='error');assert.equal(entry.blocks.length,1);assert.equal(doc.actions.find(a=>a.id==='resume').operation.kind,'resume');
});
test('publisher requests 20 records and prioritizes waiting decisions across tasks through the shared port',async()=>{
 const s=snapshot(),waiting={...s.task,id:'waiting',state:'awaiting_approval',updatedAt:1},running={...s.task,id:'running',state:'running',updatedAt:100},requests=[],published=[];
 const source={list:async()=>[running,waiting],snapshot:async(id,execution,history)=>{requests.push({id,execution,history});return{...s,task:id==='waiting'?waiting:running};},followUps:async()=>[]};
 await new ConversationPublisher(source).publish('/project',{publish:async doc=>published.push(doc.taskId)},new AbortController().signal);
 assert.deepEqual(published,['waiting','running']);assert.ok(requests.every(request=>request.execution===undefined&&request.history.limit===20&&request.history.before===undefined));
 assert.throws(()=>new ConversationPublisher(source,{historyLimit:0}),/page size/);
});
test('shared bounded snapshots retain an old pending question without loading old transcript bodies',async t=>{
 const {SqliteStore}=require('../lib/node/harness/storage/sqlite-store');const root=await fs.mkdtemp(path.join(os.tmpdir(),'gide-delivery-window-')),store=new SqliteStore(path.join(root,'tasks.sqlite'));t.after(async()=>{store.close();await fs.rm(root,{recursive:true,force:true});});
 const task={id:'window',projectPath:root,title:'Window',providerId:'fixture',state:'waiting_input',draft:'',createdAt:1,updatedAt:90};store.putTask(task);store.putInteraction({id:'old-question',key:'old-question',taskId:task.id,kind:'question',state:'pending',createdAt:1,question:{question:'Choose before continuing',options:[{id:'yes',label:'Yes'}]}});for(let n=0;n<80;n++)store.putMessage({id:'m'+n,taskId:task.id,role:'assistant',text:'Record '+n,createdAt:n+2});
 let document;const source={list:async()=>[store.task(task.id)],snapshot:async(id,execution,history)=>{assert.deepEqual(history,{limit:20});return{task:store.task(id),...store.historyPage(id,execution,history),runs:[]};},followUps:async()=>[]};await new ConversationPublisher(source).publish(root,{publish:async value=>document=value},new AbortController().signal);
 const messages=document.entries.filter(entry=>entry.kind==='message');assert.equal(messages.length,20);assert.equal(messages[0].blocks[0].text,'Record 60');assert.equal(messages.at(-1).blocks[0].text,'Record 79');assert.ok(document.entries.find(entry=>entry.id==='interaction:old-question').actions.length);assert.ok(document.history.hasMore);assert.ok(document.history.nextBefore);
});
test('current decisions and queued work project outside the transcript without changing chronological history',()=>{
 const {conversationTranscriptEntries}=require('../lib/common/conversation-delivery');const s=snapshot();s.task.state='awaiting_approval';
 s.actions=Array.from({length:5},(_,i)=>({id:'a'+i,tool:'git',method:'command',args:{repository:'repo'+i,arguments:['status']},createdAt:i+2,state:i?'requested':'awaiting_approval'}));
 s.interactions=[{id:'approval',taskId:'task',executionId:'execution',kind:'action_approval',actionId:'a0',state:'pending',createdAt:2,review:{warning:'Exact reviewed operation only.'}}];const original=JSON.stringify(s),doc=presentConversation(s);
 assert.equal(doc.work.pending.length,1);assert.equal(doc.work.pending[0].id,'action:a0');assert.equal(doc.work.pending[0].actions[0].operation.guard,interactionGuard(s.interactions[0]));assert.equal(doc.work.queue.length,4);assert.deepEqual(doc.work.queuedEntryIds,['action:a1','action:a2','action:a3','action:a4']);assert.equal(conversationTranscriptEntries(doc).length,0);assert.equal(doc.entries.length,5);assert.equal(JSON.stringify(s),original,'view placement never changes history or execution state');
 s.interactions[0].state='answered';s.actions[0].state='succeeded';s.actions[1].state='running';const next=presentConversation(s);assert.equal(next.work.pending.length,0);assert.equal(next.work.queue.length,3);assert.deepEqual(conversationTranscriptEntries(next).map(e=>e.id),['action:a0','action:a1']);
 s.task.closedAt=100;assert.deepEqual(presentConversation(s).work,{pending:[],queue:[],queuedEntryIds:[]});
});
test('free text questions stay in current work even without buttons; stale cached requests do not',()=>{
 const s=snapshot();s.interactions=[{...question(),question:{question:'Describe the target',options:[]}}];s.pendingInteractionIds=['question'];let doc=presentConversation(s);assert.equal(doc.work.pending[0].blocks[0].text,'Describe the target');assert.equal(doc.work.pending[0].actions.length,0);s.pendingInteractionIds=[];doc=presentConversation(s);assert.equal(doc.work.pending.length,0);
});
test('IDE pending panel retains guarded controls next to a collapsed queue and does not render queued cards',()=>{
 const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),{ConversationWorkPanel}=require('../lib/browser/conversation-work'),{ConversationCard}=require('../lib/browser/conversation-entry');const s=snapshot();s.interactions=[question()];s.actions=[{id:'queued',tool:'git',args:{repository:'back'},state:'requested',createdAt:3}];const doc=presentConversation(s);
 const html=renderToStaticMarkup(React.createElement(ConversationWorkPanel,{work:doc.work,renderEntry:entry=>React.createElement(ConversationCard,{entry:{...entry,blocks:entry.blocks.map(block=>block.kind==='markdown'?{...block,kind:'text'}:block)},busy:false,onAction:()=>{},onLink:()=>{}})}));assert.match(html,/Needs your attention/);assert.match(html,/Which environment/);assert.match(html,/1 action queued/);assert.ok(html.indexOf('Development')<html.indexOf('1 action queued'));assert.doesNotMatch(html,/<details[^>]*open[^>]*class="chat-work-queue"/);assert.equal((html.match(/chat-tool-card/g)||[]).length,0);assert.equal((html.match(/<button/g)||[]).length,1);
});

test('a broken conversation does not starve other approvals; failed deliveries retry without replaying successful idle tasks',async()=>{
 const {ConversationDeliveryError}=require('../lib/node/conversations/channels');let broken=true;const seen=[],tasks=['bad','good'].map((id,index)=>({id,projectPath:'/project',state:'idle',updatedAt:2-index,executionId:id}));
 const source={list:async()=>tasks,snapshot:async id=>({...snapshot(),task:tasks.find(t=>t.id===id),interactions:[{...question(),taskId:id,id:'q-'+id}]}),followUps:async()=>[]};
 const publisher=new ConversationPublisher(source),adapter={id:'fixture',publish:async(d,_signal,p)=>{seen.push([d.taskId,p.mode]);if(d.taskId==='bad'&&broken)throw Error('One unavailable conversation');}};
 await assert.rejects(publisher.publish('/project',adapter,new AbortController().signal),error=>error instanceof ConversationDeliveryError&&error.failures.length===1&&error.failures[0].taskId==='bad');
 assert.ok(seen.some(([id,mode])=>id==='good'&&mode==='attention'));assert.ok(seen.some(([id,mode])=>id==='good'&&mode==='recent'));assert.ok(!seen.some(([id,mode])=>id==='bad'&&mode==='recent'));
 broken=false;seen.length=0;await publisher.publish('/project',adapter,new AbortController().signal);assert.deepEqual(seen,[['bad','attention'],['bad','recent']]);
});
test('channel-wide delivery backoff and cancellation stop the channel without being downgraded to conversation failures',async()=>{
 const backoff=Error('Channel throttled'),seen=[],tasks=['one','two'].map(id=>({id,projectPath:'/project',state:'running',updatedAt:1})),source={list:async()=>tasks,snapshot:async id=>({...snapshot(),task:tasks.find(t=>t.id===id),interactions:[{...question(),taskId:id}]}),followUps:async()=>[]};
 const publisher=new ConversationPublisher(source),adapter={id:'fixture',failureScope:error=>error===backoff?'channel':'conversation',publish:async d=>{seen.push(d.taskId);throw backoff;}};
 await assert.rejects(publisher.publish('/project',adapter,new AbortController().signal),e=>e===backoff);assert.deepEqual(seen,['one']);
 await assert.rejects(publisher.publish('/project',adapter,AbortSignal.abort()),e=>e.name==='AbortError');assert.deepEqual(seen,['one']);
});

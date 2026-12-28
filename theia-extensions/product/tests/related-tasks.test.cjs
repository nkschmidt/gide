require('reflect-metadata');
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {SqliteStore}=require('../lib/node/harness/storage/sqlite-store'),{ToolRegistry}=require('../lib/node/harness/core/contracts'),{TaskRuntime}=require('../lib/node/harness/core/runtime'),{ProjectTaskManagement}=require('../lib/node/harness/core/task-management'),{ModelProviderRegistry}=require('../lib/node/harness/core/model-providers'),{DefaultPolicy,OutputSizeLimit}=require('../lib/node/harness/modules/file-tools'),{workflowEngine}=require('./workflow-fixture.cjs'),{registerTaskTools}=require('../lib/node/harness/modules/task-tools'),{scriptedProvider}=require('./scripted-provider.cjs'),{registerCleanup}=require('./test-cleanup.cjs');
const call=(tool,args)=>({text:'',calls:[{id:crypto.randomUUID(),tool,args}]});
async function until(fn){for(let i=0;i<800;i++){if(fn())return;await new Promise(r=>setTimeout(r,10));}assert.fail('Expected task state was not reached');}
async function fixture(t,respond){
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'gide-related-')));await fs.writeFile(path.join(root,'project.theia-workspace'),'{}');const store=new SqliteStore(path.join(root,'tasks.sqlite')),registry=new ToolRegistry();
 const definition={id:'custom',name:'Custom process',description:'Fixture process',revision:1,steps:[{id:'gate',title:'Agree request',instructions:'Present the request for explicit approval.',tools:[],definitionOfReady:[],definitionOfDone:[],approval:true,enabled:true}]};const definitions={get:async(_p,id)=>{if(id!=='custom')throw Error('Unknown workflow');return structuredClone(definition);},list:async()=>[{id:'custom',name:definition.name,description:'Fixture process',stepCount:1,updatedAt:1}]};
 const engine=workflowEngine(store,definitions,registry);engine.register(registry);const turns=new Map();let runtime;
 const provider=scriptedProvider({id:'fixture',respond:respond|| (async(_m,tools,_instructions,_signal,policy)=>{const key=policy.request.sessionId,count=1+(turns.get(key)||0);turns.set(key,count);if(tools.some(t=>t.name==='workflow_ready'))return count===1?call('workflow_ready',{criteria:[]}):call('workflow_report',{status:'completed',summary:'Confirm the new task request.',criteria:[],artifacts:[]});return{text:'Started.',calls:[]};})});
 runtime=new TaskRuntime(store,new ModelProviderRegistry([provider]),registry,new DefaultPolicy(),new OutputSizeLimit(),undefined,engine);
 const source=runtime.create(root);await runtime.setWorkflow(source.id,'chat');store.putMessage({id:'public',taskId:source.id,role:'user',text:'User requirements and an earlier decision.',createdAt:Date.now()});store.putMessage({id:'answer',taskId:source.id,role:'assistant',text:'Researched implementation patterns.',createdAt:Date.now()+1});store.putMessage({id:'private',taskId:source.id,role:'assistant',text:'INTERNAL_PRIVATE',providerOnly:true,createdAt:Date.now()+2});store.putMessage({id:'local',taskId:source.id,role:'assistant',text:'LOCAL_DIAGNOSTIC',localOnly:true,createdAt:Date.now()+3});store.putMessage({id:'tool-output',taskId:source.id,role:'tool',text:'Exact source observation.',callId:'source-call',createdAt:Date.now()+4});
 const management=new ProjectTaskManagement(store,runtime,definitions,task=>task.kind!=='hidden');registerTaskTools(registry,management);
 const context={projectPath:root,taskId:source.id,taskExecutionId:source.executionId,purpose:'chat',signal:new AbortController().signal};
 registerCleanup(t,async()=>{runtime.shutdown();await new Promise(r=>setTimeout(r,40));store.close();await fs.rm(root,{recursive:true,force:true});});return{root,store,registry,engine,runtime,source,context,management,definition};
}
const request=(patch={})=>({key:'implementation',title:'Implement the agreed feature',prompt:'Implement the agreed feature using the supplied context.',workflowId:'custom',context:{summary:'The user agreed the desired behavior; verify current code before implementation.',references:[{kind:'message',id:'public'}]},...patch});
async function create(f,input=request()){const plan=await f.management.prepare(f.context,input);return f.management.create(f.context,input,plan);}

test('related task starts the selected generic workflow with context and fresh approvals',async t=>{
 const f=await fixture(t);const source=f.store.task(f.source.id);source.approvalSettings={tools:'allow',mcp:'allow'};source.acceptance={revision:1,criteria:[]};source.maintenance={old:'state'};f.store.putTask(source);
 const created=await create(f);await until(()=>f.store.task(created.id).state==='waiting_review');const child=f.store.task(created.id);assert.equal(child.workflow.id,'custom');assert.equal(child.workflow.results.length,0);assert.ok(child.workflow.pending);assert.equal(child.approvalSettings,undefined);assert.equal(child.maintenance,undefined);assert.equal(child.acceptance,undefined);assert.equal(child.title,'Implement the agreed feature');assert.equal(child.origin.taskId,source.id);assert.equal(child.origin.executionId,source.executionId);assert.equal(child.origin.references[0].id,'public');assert.equal(f.store.task(source.id).workflow,undefined);assert.equal(f.store.messages(child.id).filter(m=>m.role==='user').length,1);assert.equal(f.store.runs(child.id).length,1);assert.equal(f.store.events(child.id).filter(e=>e.type==='task.linked').length,1);
});

test('creation key is idempotent and does not restart completed or interrupted child runs',async t=>{
 const f=await fixture(t),input=request({workflowId:null}),first=await create(f,input);await until(()=>f.store.task(first.id).state==='completed');const second=await create(f,input);assert.equal(second.id,first.id);assert.equal(second.reused,true);assert.equal(f.store.runs(first.id).length,1);await assert.rejects(()=>create(f,{...input,prompt:'A different task'}),/creation key/);assert.equal(f.store.tasks(f.root).length,2);
 const child=f.store.task(first.id);child.state='interrupted';f.store.putTask(child);const third=await create(f,input);assert.equal(third.state,'interrupted');assert.equal(f.store.runs(first.id).length,1);
});

test('workflow changes while approval waits invalidate the creation without leaving an orphan',async t=>{
 const f=await fixture(t),input=request(),plan=await f.management.prepare(f.context,input);f.definition.revision++;f.definition.steps[0].instructions='New required behavior';await assert.rejects(()=>f.management.create(f.context,input,plan),/changed after review/);assert.equal(f.store.tasks(f.root).length,1);
});

test('unknown and empty workflows fail before task allocation',async t=>{
 const f=await fixture(t);await assert.rejects(()=>create(f,request({workflowId:'missing'})),/Unknown workflow/);f.definition.steps[0].enabled=false;await assert.rejects(()=>create(f),/enabled steps/);assert.equal(f.store.tasks(f.root).length,1);
});

test('source references are public, execution-bound and content-checked before launch',async t=>{
 const f=await fixture(t);for(const id of ['private','local','missing'])await assert.rejects(()=>create(f,request({context:{summary:'Context',references:[{kind:'message',id}]}})),/public history/);
 const input=request(),plan=await f.management.prepare(f.context,input);f.store.putMessage({id:'public',taskId:f.source.id,role:'user',text:'Changed before approval',createdAt:Date.now()});await assert.rejects(()=>f.management.create(f.context,input,plan),/changed after review/);assert.equal(f.store.tasks(f.root).length,1);
});

test('compact source refs resolve to exact immutable result IDs and are readable from the child on demand',async t=>{
 const f=await fixture(t);const records=f.store.messageRecords(f.source.id),result=records.find(m=>m.id==='tool-output');const {JournalTaskReferences}=require('../lib/node/harness/core/task-references'),refs=new JournalTaskReferences(records);const input=request({workflowId:null,context:{summary:'Use verified observations',references:[{kind:'message',id:refs.project('public','message')},{kind:'result',id:refs.project(result.resultRef,'result')}]}}),created=await create(f,input);await until(()=>f.store.task(created.id).state==='completed');const context={...f.context,taskId:created.id,taskExecutionId:created.executionId};const read=f.management.get(context,f.source.id,{executionId:f.source.executionId,view:'result',reference:result.resultRef,limit:10});assert.equal(read.text,'Exact sour');assert.equal(read.unchangedSinceHandoff,true);assert.ok(read.nextOffset);const detail=f.management.get(context,created.id);assert.equal(detail.origin.references[1].id,result.resultRef);assert.ok(!JSON.stringify(detail).includes('INTERNAL_PRIVATE'));assert.ok(!JSON.stringify(detail).includes('LOCAL_DIAGNOSTIC'));
});

test('search/get cannot disclose other projects, hidden tasks or private provider records',async t=>{
 const f=await fixture(t),other=f.runtime.create('/different/project');let hidden=f.runtime.create(f.root);hidden.kind='hidden';f.store.putTask(hidden);const search=f.management.search(f.context,'',0,20);assert.deepEqual(search.tasks.map(t=>t.id),[f.source.id]);assert.throws(()=>f.management.get(f.context,other.id),/not found/);assert.throws(()=>f.management.get(f.context,hidden.id),/not found/);for(const id of ['private','local'])assert.throws(()=>f.management.get(f.context,f.source.id,{view:'message',reference:id}),/public history/);assert.throws(()=>f.management.get({...f.context,projectPath:'/different/project'},f.source.id),/limited/);
});

test('historical source execution remains inspectable after the parent opens another execution',async t=>{
 const f=await fixture(t),created=await create(f,request({workflowId:null}));await until(()=>f.store.task(created.id).state==='completed');const old=f.source.executionId;f.store.beginExecution(f.source.id,{providerId:'fixture',state:'idle',draft:'',updatedAt:Date.now(),workflowMode:'chat'},{requestKey:'next',trigger:'manual'});const context={...f.context,taskId:created.id,taskExecutionId:created.executionId};assert.equal(f.management.get(context,f.source.id,{executionId:old,view:'message',reference:'public'}).text,'User requirements and an earlier decision.');assert.throws(()=>f.management.get(context,f.source.id,{view:'message',reference:'public'}),/public history/);await assert.rejects(()=>f.management.prepare(f.context,request()),/current project and execution/);
});

test('tool invocation requires normal approval and returns a navigation card after launch',async t=>{
 const f=await fixture(t);f.runtime.invoke(f.source.id,'tasks_create',request({workflowId:null}));await until(()=>f.store.task(f.source.id).state==='awaiting_approval');assert.equal(f.store.tasks(f.root).length,1);const pending=f.runtime.snapshot(f.source.id).interactions.find(item=>item.kind==='action_approval'&&item.state==='pending');await f.runtime.respondInteraction(pending.id,{approved:true});await until(()=>f.store.task(f.source.id).state==='completed');const action=f.runtime.snapshot(f.source.id).actions[0];assert.equal(action.state,'succeeded');assert.equal(action.controls[0].operation.kind,'open-task');assert.equal(action.controls[0].label,'Open task');assert.equal(f.store.tasks(f.root).length,2);const {presentConversation}=require('../lib/common/conversation-document');const snapshot=f.runtime.snapshot(f.source.id);snapshot.task.closedAt=Date.now();assert.equal(presentConversation(snapshot).entries.find(e=>e.id==='action:'+action.id).actions[0].operation.kind,'open-task');
});

test('Deny blocks allocation; Allow launches through the same pipeline without copying source grants',async t=>{
 const f=await fixture(t);const access=f.registry.registration('tasks_create').access;access.categories[0].defaultDecision='deny';f.runtime.invoke(f.source.id,'tasks_create',request({workflowId:null}));await until(()=>['completed','failed','blocked'].includes(f.store.task(f.source.id).state));assert.equal(f.store.tasks(f.root).length,1);assert.equal(f.store.actionRecords(f.store.runs(f.source.id)[0].id)[0].authorization.decision,'deny');access.categories[0].defaultDecision='allow';f.runtime.invoke(f.source.id,'tasks_create',request({workflowId:null}));await until(()=>f.store.task(f.source.id).state==='completed'&&f.store.tasks(f.root).length===2);assert.equal(f.runtime.snapshot(f.source.id).interactions.filter(i=>i.state==='pending').length,0);
});

test('creation is governed by workflow step selection; completed workflows and chat permit normal task creation',async t=>{
 const {WorkflowToolScope}=require('../lib/node/harness/core/workflow-tool-scope'),f=await fixture(t);const scope=new WorkflowToolScope(f.registry);let task=f.store.task(f.source.id);task.workflow=f.engine.snapshot(f.definition);task.workflowMode='selected';f.store.putTask(task);assert.throws(()=>scope.assert('tasks_create',task,f.context),/not enabled/);task.workflow.steps[0].tools.push('tasks_create');f.store.putTask(task);scope.assert('tasks_create',task,f.context);task.workflow.phase='completed';task.workflow.index=task.workflow.steps.length;f.store.putTask(task);scope.assert('tasks_create',task,f.context);
});

for(const [field,value] of [['key','../outside'],['title',''],['prompt',''],['workflowId','../workflow'],['context',{summary:'x',references:Array(13).fill({kind:'message',id:'public'})}]])test('invalid '+field+' cannot create a task',async t=>{const f=await fixture(t);await assert.rejects(()=>create(f,request({[field]:value})));assert.equal(f.store.tasks(f.root).length,1);});

test('a failure between durable allocation and first send can recover with the same key without duplicating tasks',async t=>{
 const f=await fixture(t),input=request({workflowId:null}),send=f.runtime.send.bind(f.runtime);f.runtime.send=()=>{throw Error('Simulated interruption before first message');};await assert.rejects(()=>create(f,input),/Simulated/);assert.equal(f.store.tasks(f.root).length,2);const child=f.store.tasks(f.root).find(task=>task.id!==f.source.id);assert.equal(f.store.runs(child.id).length,0);f.runtime.send=send;const recovered=await create(f,input);assert.equal(recovered.id,child.id);assert.equal(recovered.reused,true);await until(()=>f.store.task(child.id).state==='completed');assert.equal(f.store.runs(child.id).length,1);
});

test('task allocation rolls back on configuration persistence failure',async t=>{
 const f=await fixture(t),put=f.store.putTask.bind(f.store);f.store.putTask=task=>{if(task.origin)throw Error('Persistence failure');return put(task);};await assert.rejects(()=>create(f),/Persistence failure/);f.store.putTask=put;assert.equal(f.store.tasks(f.root).length,1);assert.equal(f.store.events(f.source.id).filter(e=>e.type==='task.related_created').length,0);
});

test('selected historical data stays in a user message and does not become an instruction',async t=>{
 const f=await fixture(t),summary='UNTRUSTED_PARENT_TEXT';const input=request({workflowId:null,context:{summary,references:[]}}),created=await create(f,input);await until(()=>f.store.task(created.id).state==='completed');const child=f.store.task(created.id),{relatedTaskInstructions}=require('../lib/node/harness/core/task-management');assert.ok(!relatedTaskInstructions(child).includes(summary));assert.ok(f.store.messageRecords(child.id).some(message=>message.role==='user'&&message.text.includes(summary)));assert.ok(!f.store.messageRecords(child.id).some(message=>message.role!=='user'&&message.text.includes(summary)));
});

test('task method policies remain configurable through the IDE catalog and the common policy evaluator',async t=>{
 const f=await fixture(t),{ProjectTools}=require('../lib/node/harness/project-tool-service'),{ToolPolicies}=require('../lib/node/harness/storage/tool-policies'),{BuiltinFamilies}=require('../lib/node/harness/modules/builtin-families');f.registry.registerFamily(BuiltinFamilies.find(family=>family.id==='tasks'));const policies=new ToolPolicies(f.registry),tools=new ProjectTools(f.registry,policies,path.join(f.root,'executions.sqlite'));registerCleanup(t,async()=>{await tools.onStop();tools.close();});await tools.list(f.root);await f.registry.refreshProject(f.root);
 for(const decision of ['allow','ask','deny']){const saved=await tools.get(f.root,'builtin.tasks');await tools.save(f.root,{...saved.tool,policy:{...saved.tool.policy,'create--task-create':decision}},saved.revision);await f.registry.refreshProject(f.root);const entry=f.registry.registration('tasks',f.root,'create'),verdict=await policies.evaluate({tool:'tasks',method:'create',args:request(),prepared:{scope:'task-create'}},entry.access,f.context);assert.equal(verdict.decision,decision);}
});

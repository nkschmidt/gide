require('reflect-metadata');
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {registerCleanup}=require('./test-cleanup.cjs');
const {WorkflowEngine}=require('../lib/node/harness/core/workflow-engine');
const {ToolRegistry}=require('../lib/node/harness/core/contracts');
const {SqliteStore}=require('../lib/node/harness/storage/sqlite-store');
const {SafeToolError}=require('../lib/node/harness/core/tool-errors');
const {updateAcceptance}=require('../lib/node/harness/core/task-acceptance');
const {acceptanceUnresolved}=require('../lib/common/task-service');
const {JournalWorkflowState}=require('../lib/node/harness/core/workflow-state');
const step=(id,extra={})=>({id,title:id,instructions:'Assess the requested work.',tools:[],definitionOfReady:[],definitionOfDone:[],enabled:true,approval:false,...extra});
async function fixture(t,steps,options={}){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'gide-modular-')),store=new SqliteStore(path.join(root,'tasks.sqlite')),tools=new ToolRegistry();registerCleanup(t,()=>{store.close();return fs.rm(root,{recursive:true,force:true});});
 const engine=new WorkflowEngine(store,{},tools,[],options.artifacts,options.features,options.validators);const task={id:'task',providerId:'fixture',projectPath:root,title:'Any domain',state:'idle',draft:'',createdAt:1,updatedAt:1,workflow:engine.snapshot({id:'arbitrary',name:'An unrelated process',revision:1,steps},'active')};store.putTask(task);
 return{root,store,tools,engine,task,context:{taskId:task.id,projectPath:root,signal:new AbortController().signal}};
}
const report={status:'completed',summary:'Result assessed.',criteria:[],artifacts:[]};
test('optional capability never adds result requirements and the engine never invokes it',async t=>{
 let executions=0;const f=await fixture(t,[step('any',{tools:['optional_writer']})]);f.tools.register({definition:{name:'optional_writer',description:'Optional',parameters:{}},workflowOperations:['changeset-write'],prepare:async()=>({}),execute:async()=>{executions++;return 'unused';}});
 await f.engine.ready({criteria:[]},f.context);await f.engine.report(report,f.context);assert.equal(f.store.task(f.task.id).workflow.phase,'completed');assert.equal(executions,0);
 const instructions=await f.engine.instructions({...f.task,workflow:f.engine.snapshot({id:'custom',name:'Custom',revision:1,steps:[step('x')]},'active')});assert.doesNotMatch(instructions,/ChangeSet|context_update|Git|branches/);
});
test('explicit result validators and artifacts work for a non-development domain and fail closed when missing',async t=>{
 let checks=0;const f=await fixture(t,[step('measure',{resultChecks:['calibration-receipt']})],{artifacts:{read:async(_project,file)=>({path:file,digest:'calibrated'})},validators:[{id:'calibration-receipt',name:'Calibration receipt',description:'Receipt',validate:async result=>{checks++;if(!result.artifacts.some(item=>item.path==='receipt.data'))throw new SafeToolError('Receipt required');}}]});
 await f.engine.ready({criteria:[]},f.context);await assert.rejects(()=>f.engine.report(report,f.context),/Receipt required/);await f.engine.report({...report,artifacts:['receipt.data']},f.context);assert.equal(checks,2);assert.equal(f.store.task(f.task.id).workflow.phase,'completed');
 const g=await fixture(t,[step('unknown',{resultChecks:['uninstalled']})]);await g.engine.ready({criteria:[]},g.context);await assert.rejects(()=>g.engine.report(report,g.context),/not installed/);assert.equal(g.store.task(g.task.id).workflow.phase,'active');
});
test('rework invalidates only dependent evidence while model assessments and independent criteria stay intact',async t=>{
 const f=await fixture(t,[step('api'),step('docs',{dependsOn:[]}),step('review',{dependsOn:['api']})]);const task=f.store.task(f.task.id);task.workflow.index=2;task.workflow.results=[{stepId:'api',revision:1,inputs:{},ready:[],done:[],artifacts:[],summary:'API'},{stepId:'docs',revision:2,inputs:{},ready:[],done:[],artifacts:[],summary:'Docs'}];f.store.putTask(task);
 f.store.putRun({id:'run',taskId:task.id,kind:'model',state:'completed',steps:1,createdAt:1,updatedAt:1});
 for(const id of ['api','docs'])f.store.putAction({id,taskId:task.id,runId:'run',callId:id,tool:'verify',args:{},reason:'Verified',state:'succeeded',result:'passed',workflowContext:{workflowRunId:task.workflow.instanceId,stepId:id,revision:1},createdAt:1,updatedAt:1});
 task.acceptance=updateAcceptance(task,['api','docs'].map(id=>({id,text:id,status:'met',explanation:id+' passed',references:[id]})),f.store);f.store.putTask(task);const independent=structuredClone(task.acceptance.criteria[1]);
 f.engine.revise({stepId:'api',reason:'Change only the API behavior.'},f.context);const revised=f.store.task(task.id);assert.equal(revised.acceptance.criteria[0].status,'met');assert.equal(revised.acceptance.criteria[0].explanation,'api passed');assert.equal(revised.acceptance.criteria[0].evidence.freshness,'stale');assert.ok(acceptanceUnresolved(revised.acceptance.criteria[0]));assert.deepEqual(revised.acceptance.criteria[1],independent);
 revised.acceptance=updateAcceptance(revised,[{id:'api',text:'api',status:'not_verified',explanation:'Needs the requested implementation.',references:[]}],f.store);assert.equal(revised.acceptance.criteria[0].status,'not_verified');assert.deepEqual(revised.acceptance.criteria[1],independent);
});
test('feature state remains opaque, isolated and read-only through the state port',async t=>{
 const f=await fixture(t,[step('x')]),state=new JournalWorkflowState(f.store);state.write(f.context,'calibration',{sensor:'A'});const value=state.read(f.store.task(f.task.id).workflow,'calibration');value.sensor='B';assert.deepEqual(state.read(f.store.task(f.task.id).workflow,'calibration'),{sensor:'A'});assert.equal(f.store.task(f.task.id).workflow.branches,undefined);
});
test('asynchronous dependency validation preserves a concurrent draft and rejects a replaced step',async t=>{
 for(const replaceStep of [false,true]){
  let release,entered,block=false;const enteredPromise=new Promise(resolve=>entered=resolve);
  const artifacts={read:async(_project,file)=>{if(block){entered();await new Promise(resolve=>release=resolve);}return{path:file,digest:'same-artifact'};}};
  const f=await fixture(t,[step('first',{outputs:['report','artifacts']}),step('second',{dependsOn:['first'],inputBindings:{first:['artifacts']}})],{artifacts});
  await f.engine.ready({criteria:[]},f.context);await f.engine.report({...report,artifacts:['receipt.data']},f.context);
  block=true;const pending=f.engine.ready({criteria:[]},f.context);await enteredPromise;
  const current=f.store.task(f.task.id);current.draft='Typed while validation was running.';if(replaceStep){current.workflow.revision++;current.workflow.index=0;}f.store.putTask(current);release();
  if(replaceStep)await assert.rejects(pending,/step changed/);else await pending;
  assert.equal(f.store.task(f.task.id).draft,'Typed while validation was running.');assert.equal(f.store.task(f.task.id).workflow.index,replaceStep?0:1);
 }
});

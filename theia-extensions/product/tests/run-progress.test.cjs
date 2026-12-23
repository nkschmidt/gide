require('reflect-metadata');
const {test}=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs/promises');const os=require('node:os');const path=require('node:path');
const {ProgressRunPolicy}=require('../lib/node/harness/core/run-progress');
const {captureToolProgress,jsonProgress}=require('../lib/node/harness/core/tool-progress');
const {ToolRegistry}=require('../lib/node/harness/core/contracts');
const {SqliteStore}=require('../lib/node/harness/storage/sqlite-store');
const {TaskRuntime}=require('../lib/node/harness/core/runtime');
const {ModelProviderRegistry}=require('../lib/node/harness/core/model-providers');
const {DefaultPolicy,scopeAccess}=require('../lib/node/harness/core/tool-access');
const {OutputSizeLimit,ReadFilesExecutor}=require('../lib/node/harness/modules/file-tools');
const {SearchRepositoryExecutor}=require('../lib/node/harness/modules/repository-tools');
const {registerCleanup}=require('./test-cleanup.cjs');
const task={id:'task',providerId:'fixture'};const run={id:'run',taskId:'task',steps:0};
const action=(turn,args={page:turn},extra={})=>({id:'a'+turn,taskId:'task',runId:'run',tool:'fixture',args,state:'succeeded',result:'same result',modelTurn:turn,...extra});
function observed(turn,executor,args,result,owner=task){const item=action(turn,args,{result});item.progress=captureToolProgress(executor,item,result,owner);return item;}
const wait=async check=>{const end=Date.now()+15000;while(!check()){if(Date.now()>end)assert.fail('Timed out');await new Promise(r=>setTimeout(r,5));}};
test('all task kinds and workflows can exceed former 12/80 ceilings while making progress',()=>{
 const policy=new ProgressRunPolicy();const actions=Array.from({length:500},(_,index)=>action(index+1));
 for(const owner of [{...task,kind:'chat',workflowMode:'chat'},{...task,kind:'repository-analysis'},{...task,workflow:{phase:'active'}}]){const value=policy.assess(owner,{...run,steps:500},actions);assert.equal(value.exhausted,false);assert.equal(value.stalledTurns,0);assert.match(value.instructions,/no fixed model-turn limit/);}
});
test('new IDs, timestamps and different JSON key order cannot keep repeated unknown requests alive',()=>{
 const policy=new ProgressRunPolicy();const actions=Array.from({length:10},(_,i)=>action(i+1,i%2?{b:2,a:1}:{a:1,b:2},{id:'random-'+i,callId:'nonce-'+i,result:JSON.stringify({id:'execution-'+i,at:i})}));
 const value=policy.assess(task,{...run,steps:10},actions);assert.equal(value.exhausted,true);assert.equal(value.stalledTurns,9);
});
test('cycles of successful requests and repeated errors pause without counting parallel calls as extra turns',()=>{
 const policy=new ProgressRunPolicy();const cycle=Array.from({length:10},(_,i)=>action(i+1,{target:i%2}));assert.equal(policy.assess(task,{...run,steps:10},cycle).exhausted,true);
 const failures=Array.from({length:8},(_,i)=>action(i+1,{nonce:i},{state:i%2?'denied':'failed'}));assert.equal(policy.assess(task,{...run,steps:8},failures).stalledTurns,8);
 const batch=[action(1,{page:1}),action(1,{page:2}),action(2,{page:1}),action(2,{page:2})];assert.equal(policy.assess(task,{...run,steps:2},batch).stalledTurns,1);
 assert.equal(policy.assess(task,{...run,steps:8},[action(8,{}, {runId:'foreign'}),action(8,{}, {taskId:'foreign'})]).exhausted,true);
});
test('semantic observations recognize changed source but not an A/B cycle of previously seen values',()=>{
 const executor={progress:jsonProgress};const actions=Array.from({length:10},(_,i)=>observed(i+1,executor,{path:'source.ts'},JSON.stringify({content:i%2?'two':'one'})));
 assert.equal(new ProgressRunPolicy().assess(task,{...run,steps:10},actions).stalledTurns,8);
 const evolving=Array.from({length:100},(_,i)=>observed(i+1,executor,{path:'source.ts'},JSON.stringify({content:'version-'+i})));assert.equal(new ProgressRunPolicy().assess(task,{...run,steps:100},evolving).exhausted,false);
});
test('file progress filters failed entries, normalizes path order, and credits new content',()=>{
 const executor=new ReadFilesExecutor();const first=observed(1,executor,{},JSON.stringify({files:[{path:'b',content:'two'},{path:'a',content:'one'}]}));const repeat=observed(2,executor,{},JSON.stringify({files:[{path:'a',content:'one'},{path:'b',content:'two'},{path:'missing',error:'not found'}]}));assert.equal(first.progress.request,repeat.progress.request);assert.equal(first.progress.value,repeat.progress.value);
 assert.equal(observed(3,executor,{},JSON.stringify({files:[{path:'a',error:'not found'}]})).progress.eligible,false);
});
test('batch search IDs and ordering are transport metadata, not progress',()=>{
 const executor=new SearchRepositoryExecutor();const base={repository:'back',path:'.',offset:0,mode:'content'};
 const args={queries:[{id:'one',...base,query:'One'},{id:'two',...base,query:'Two'}]};const result=JSON.stringify({results:args.queries.map(q=>({id:q.id,query:q.query,matches:[],fileOffset:0,nextOffset:null}))});
 const first=observed(1,executor,args,result);const reversed={queries:[{id:'new-two',...base,query:'two'},{id:'new-one',...base,query:'one'}]};const repeat=observed(2,executor,reversed,JSON.stringify({results:reversed.queries.map(q=>({id:q.id,query:q.query,matches:[],fileOffset:0,nextOffset:null}))}));assert.equal(first.progress.request,repeat.progress.request);assert.equal(first.progress.value,repeat.progress.value);
 const failed=observed(3,executor,args,JSON.stringify({results:[{id:'one',error:'timeout'},{id:'two',error:'timeout'}]}));assert.equal(failed.progress.eligible,false);
});
test('workflow progress uses engine states, not generated explanations, revision numbers or references',()=>{
 const owner={...task,workflow:{instanceId:'workflow',index:0,steps:[{id:'study'},{id:'implement'}],phase:'active',ready:[{index:0,status:'met'}]}};
 const actions=Array.from({length:10},(_,i)=>{owner.workflow.revision=i;return observed(i+1,{turnControl:true},{explanation:'new words '+i},'done',owner);});assert.equal(new ProgressRunPolicy().assess(owner,{...run,steps:10},actions).exhausted,true);
 owner.workflow.index=1;actions.push(observed(11,{turnControl:true},{},'done',owner));assert.equal(new ProgressRunPolicy().assess(owner,{...run,steps:11},actions).stalledTurns,0);
});
test('failed native executions and broken progress reporters cannot claim progress',()=>{
 const item=action(1);assert.equal(captureToolProgress({},item,'new result',task,false).eligible,false);assert.equal(captureToolProgress({progress:{observe:()=>{throw Error('fixture');}}},item,'new result',task).eligible,false);
});
async function fixture(t,execute,respond){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'gide-progress-'));registerCleanup(t,()=>fs.rm(root,{recursive:true,force:true}));const store=new SqliteStore(path.join(root,'tasks.sqlite'));registerCleanup(t,()=>store.close());const registry=new ToolRegistry();registry.register({definition:{name:'probe',description:'Fixture',parameters:{type:'object',properties:{page:{type:'integer'}},required:['page'],additionalProperties:false}},access:scopeAccess({read:'allow'},()=> 'read',['read']),prepare:async()=>({}),execute});
 const runtime=new TaskRuntime(store,new ModelProviderRegistry([{id:'fixture',respond}]),registry,new DefaultPolicy(),new OutputSizeLimit());registerCleanup(t,async()=>{runtime.shutdown();await new Promise(r=>setTimeout(r,30));});const created=runtime.create(root);runtime.send(created.id,'Inspect','request');return{store,runtime,task:created};
}
test('ordinary chat completes more than twelve useful model turns in one run',async t=>{
 let turns=0;const f=await fixture(t,async args=>'page '+args.page,async()=>++turns<=20?{outcome:'actions',text:'',calls:[{id:'c'+turns,tool:'probe',args:{page:turns}}]}:{outcome:'message',text:'Finished',calls:[]});await wait(()=>f.store.task(f.task.id).state==='completed');assert.equal(turns,21);assert.equal(f.store.runs(f.task.id).length,1);assert.ok(f.store.actions(f.store.runs(f.task.id)[0].id).every(a=>a.progress?.eligible));
});
test('a looping chat pauses with saved history and explicit Continue resumes without replaying executions',async t=>{
 let calls=0,executed=0,resumed=false;const f=await fixture(t,async()=>JSON.stringify({execution:++executed,timestamp:executed}),async()=>resumed?{outcome:'message',text:'Reviewed the blocker.',calls:[]}:{outcome:'actions',text:'',calls:[{id:'repeat-'+(++calls),tool:'probe',args:{page:1}}]});
 await wait(()=>f.store.task(f.task.id).state==='interrupted');assert.equal(calls,9);assert.equal(executed,9);assert.match(f.store.runs(f.task.id)[0].error,/without new progress/);assert.ok(f.store.events(f.task.id).some(event=>event.type==='run.progress_stalled'));assert.equal(f.store.actions(f.store.runs(f.task.id)[0].id).length,9);
 await new Promise(r=>setTimeout(r,20));resumed=true;f.runtime.resume(f.task.id);await wait(()=>f.store.task(f.task.id).state==='completed');assert.equal(executed,9);assert.equal(f.store.runs(f.task.id).length,2);
});
test('lifecycle participants credit verified state changes for repeated commands without trusting their output IDs',async t=>{
 let turns=0;const f=await fixture(t,async()=>JSON.stringify({id:'run-'+turns}),async()=>++turns<=20?{outcome:'actions',text:'',calls:[{id:'state-'+turns,tool:'probe',args:{page:1}}]}:{outcome:'message',text:'Finished',calls:[]});
 const {TaskLifecycle}=require('../lib/node/harness/core/task-lifecycle');const lifecycle=new TaskLifecycle();lifecycle.register({id:'verified-source',observe:async()=>{},afterAction:async(owner)=>{const saved=f.store.task(owner.id);saved.maintenance={revision:(saved.maintenance?.revision||0)+1};f.store.putTask(saved);},progress:owner=>({revision:owner.maintenance?.revision||0}),instructions:()=>'',references:()=>[],assertSettled:()=>{}});f.runtime.tools.lifecycle=lifecycle;
 await wait(()=>f.store.task(f.task.id).state==='completed');assert.equal(turns,21);assert.equal(f.store.runs(f.task.id).length,1);
});
test('new diagnostic requests cannot hide repeated failures; verified state changes reset retry detection',()=>{
 const policy=new ProgressRunPolicy();const actions=[];
 for(let n=0;n<8;n++){actions.push(action(n*2+1,{command:'same'},{state:'failed'}));actions.push(action(n*2+2,{diagnostic:n}));}
 const stuck=policy.assess(task,{...run,steps:16},actions);assert.equal(stuck.exhausted,true);assert.equal(stuck.reason,'repeated_failure');assert.equal(stuck.repeatedFailures,8);assert.equal(stuck.stalledTurns,0);
 const useful=[];let turn=0;
 for(let n=0;n<30;n++){for(let attempt=0;attempt<4;attempt++)useful.push(action(++turn,{command:'same'},{state:'failed'}));useful.push(action(++turn,{patch:n},{progress:{eligible:true,request:'patch-'+n,checkpoint:'verified-source-'+n}}));}
 const advancing=policy.assess(task,{...run,steps:turn},useful);assert.equal(advancing.exhausted,false);assert.equal(advancing.repeatedFailures,0);
});

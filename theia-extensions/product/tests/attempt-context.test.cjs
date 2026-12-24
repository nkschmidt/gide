const {test}=require('node:test');const assert=require('node:assert/strict');
const {attemptInstructions}=require('../lib/node/harness/core/attempt-context');
const {RepositoryWorkflowObserver}=require('../lib/node/harness/modules/repository-workflow-observer');

test('Continue distinguishes historical errors, execution scope and fresh successful retries without changing history',()=>{
 const run={id:'retry',executionId:'execution',trigger:'continue'};
 const runs=[{id:'foreign',executionId:'another-execution'},{id:'old',executionId:'execution'},run];
 const actions={foreign:[{id:'foreign-error',state:'failed',error:'must not appear'}],old:[{id:'failed-publish',tool:'custom',method:'publish',args:{target:'one'},state:'failed',error:'Old implementation error'}],retry:[]};
 const store={runs:()=>runs,actionRecords:id=>actions[id]};const before=structuredClone(actions);
 let text=attemptInstructions(store,{id:'task'},run);assert.match(text,/Old implementation error/);assert.doesNotMatch(text,/foreign-error|must not appear/);assert.match(text,/reassess/);assert.match(text,/does not grant access/);assert.deepEqual(actions,before);
 actions.retry.push({id:'succeeded-publish',tool:'custom',method:'publish',args:{target:'one'},state:'succeeded'});
 text=attemptInstructions(store,{id:'task'},run);assert.doesNotMatch(text,/Old implementation error/);assert.match(text,/succeeded-publish/);assert.equal(actions.old[0].error,'Old implementation error');
});

test('repository context labels immutable base commits separately from current HEAD and has no inferred commit receipt',()=>{
 const task={workflow:{state: {'repository-work': {repo:{branch:'feature/work',base:'main',head:'initial-commit'}}}}};
 const view=new RepositoryWorkflowObserver().context(task);
 assert.deepEqual(view.repositories,[{repository:'repo',baseCommit:'initial-commit',targetCommit:undefined,sourceWorkflowRunId:undefined}]);
 assert.match(view.authority,/NOT current HEAD/);assert.match(view.authority,/do not|Never/);assert.equal(view.repositories[0].head,undefined);
});

test('Continue persists its intent and gives the next model attempt fresh authority without replaying successful work',async t=>{
 require('reflect-metadata');
 const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
 const {ToolRegistry}=require('../lib/node/harness/core/contracts');const {TaskRuntime}=require('../lib/node/harness/core/runtime');
 const {SqliteStore}=require('../lib/node/harness/storage/sqlite-store');const {DefaultPolicy,OutputSizeLimit,SafeToolError}=require('../lib/node/harness/modules/file-tools');
 const {ModelProviderRegistry}=require('../lib/node/harness/core/model-providers');const {scriptedProvider}=require('./scripted-provider.cjs');
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'gide-continue-context-')),store=new SqliteStore(path.join(root,'tasks.sqlite')),tools=new ToolRegistry();let repaired=false,turn=0,executed=0;
 tools.register({definition:{name:'probe',description:'Read current capability.',parameters:{type:'object',properties:{},required:[],additionalProperties:false}},access:{categories:[{id:'read',label:'Read',defaultDecision:'allow'}],classify:()=> 'read'},prepare:async()=>{if(!repaired)throw new SafeToolError('Earlier implementation failed.');return{};},execute:async()=>{executed++;return 'current result';}});
 const provider=scriptedProvider({id:'fixture',respond:async(_messages,_definitions,instructions)=>{
  ++turn;if(turn===1||turn===3){if(turn===3){assert.match(instructions,/"trigger":"continue"/);assert.match(instructions,/Earlier implementation failed/);assert.match(instructions,/reassess/);}return{text:'',calls:[{id:'probe-'+turn,tool:'probe',args:{}}]};}
  if(turn===4)assert.doesNotMatch(instructions,/Earlier implementation failed/);
  return{text:'Finished this attempt.',calls:[]};
 }});
 const runtime=new TaskRuntime(store,new ModelProviderRegistry([provider]),tools,new DefaultPolicy(),new OutputSizeLimit());
 t.after(async()=>{runtime.shutdown();store.close();await fs.rm(root,{recursive:true,force:true});});
 const until=async fn=>{for(let i=0;i<300;i++){if(fn())return;await new Promise(r=>setTimeout(r,10));}throw Error('Timed out');};
 const task=runtime.create(root);runtime.send(task.id,'Read current state','request');await until(()=>store.task(task.id).state==='completed');assert.equal(executed,0);
 const old=runtime.snapshot(task.id).actions[0];repaired=true;runtime.resume(task.id);await until(()=>store.task(task.id).state==='completed');
 assert.equal(executed,1);assert.equal(store.runs(task.id).at(-1).trigger,'continue');assert.equal(store.action(old.id).state,'failed');assert.equal(runtime.snapshot(task.id).actions.at(-1).state,'succeeded');
});

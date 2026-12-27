const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {TaskRuntime}=require('../lib/node/harness/core/runtime');
const {SqliteStore}=require('../lib/node/harness/storage/sqlite-store');
const {ToolRegistry}=require('../lib/node/harness/core/contracts');
const {ModelProviderRegistry}=require('../lib/node/harness/core/model-providers');
const {DefaultPolicy,OutputSizeLimit}=require('../lib/node/harness/modules/file-tools');
const {ActionJournal}=require('../lib/node/harness/core/action-journal');
const {presentConversation}=require('../lib/common/conversation-document');
const {scriptedProvider}=require('./scripted-provider.cjs');
const gate=()=>{let resolve,reject;const promise=new Promise((r,j)=>{resolve=r;reject=j;});return{promise,resolve,reject};};
async function until(check){for(let i=0;i<300;i++){if(check())return;await new Promise(r=>setTimeout(r,10));}assert.fail('Expected action phase was not reached');}
async function fixture(t,{decision='allow',review=false}={}){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'gide-action-status-'));
 const store=new SqliteStore(path.join(root,'tasks.sqlite')),tools=new ToolRegistry();
 const prepare=gate(),assess=gate(),execute=gate();let executed=0,calls=0;
 if(review)tools.middleware.register({id:'fixture-review',version:'1.0.0',activity:{assess:'Fixture review'},validate(){},assess:async()=>{await assess.promise;return{};}});
 tools.register({definition:{name:'phase_fixture',description:'Status fixture',parameters:{type:'object',properties:{}}},access:{categories:[{id:'read',label:'Read',defaultDecision:decision}],classify:()=> 'read',analyze:()=>({category:'read',effects:['read']})},...(review?{middleware:[{id:'fixture-review',configuration:{}}]}:{}),prepare:async()=>{await prepare.promise;return{};},execute:async()=>{executed++;await execute.promise;return 'Fixture result';}});
 const provider=scriptedProvider({id:'fixture',respond:async()=>++calls===1?{text:'Inspect',calls:[{id:'first',tool:'phase_fixture',args:{}},{id:'second',tool:'phase_fixture',args:{}}]}:{text:'Done',calls:[]}});
 const runtime=new TaskRuntime(store,new ModelProviderRegistry([provider]),tools,new DefaultPolicy(),new OutputSizeLimit()),task=runtime.create(root);
 t.after(async()=>{runtime.shutdown();prepare.resolve();assess.resolve();execute.resolve();await runtime.cancelAndWait(task.id);store.close();await fs.rm(root,{recursive:true,force:true});});
 return{runtime,store,task,prepare,assess,execute,get executed(){return executed;},snapshot:()=>runtime.snapshot(task.id)};
}
function cards(f){return presentConversation(f.snapshot()).entries.filter(e=>e.kind==='tool');}
test('all tools expose queued, preparing and running independently of optional middleware',async t=>{
 const f=await fixture(t);f.runtime.send(f.task.id,'Inspect','start');
 await until(()=>f.snapshot().actions[0]?.state==='preparing');
 assert.deepEqual(cards(f).map(c=>c.status),['Preparing','Queued']);assert.ok(cards(f).every(c=>!c.activity));
 f.prepare.resolve();await until(()=>f.snapshot().actions[0]?.state==='running');
 assert.deepEqual(cards(f).map(c=>c.status),['Running','Queued']);assert.ok(cards(f).every(c=>!c.activity));
 f.execute.resolve();await until(()=>f.snapshot().task.state==='completed');assert.equal(f.executed,2);assert.ok(cards(f).every(c=>c.status==='Completed'&&!c.activity));
});
test('middleware activity exists only inside its hook, and approval does not repeat preparation or weaken Ask',async t=>{
 const f=await fixture(t,{review:true,decision:'ask'});f.runtime.send(f.task.id,'Inspect','start');
 await until(()=>f.snapshot().actions[0]?.state==='preparing');assert.equal(cards(f)[0].activity,undefined);
 f.prepare.resolve();await until(()=>!!cards(f)[0]?.activity);
 assert.equal(cards(f)[0].status,'Preparing');assert.deepEqual(cards(f)[0].activity,{source:'fixture-review',label:'Fixture review'});
 assert.equal(cards(f)[1].activity,undefined);assert.equal(f.executed,0);
 f.assess.resolve();await until(()=>f.snapshot().task.state==='awaiting_approval');
 assert.equal(cards(f)[0].status,'Needs approval');assert.equal(cards(f)[0].activity,undefined);assert.equal(f.executed,0);
 await until(()=>{try{f.runtime.decide(f.snapshot().actions[0].id,true);return true;}catch{return false;}});
 await until(()=>f.snapshot().actions[0].state==='running');assert.equal(cards(f)[0].activity,undefined);
 f.execute.resolve();await until(()=>f.snapshot().actions[1]?.state==='awaiting_approval');
 assert.equal(f.executed,1);assert.equal(f.store.approvals(f.snapshot().actions[1].id)[0].state,'pending');
 await until(()=>{try{f.runtime.decide(f.snapshot().actions[1].id,false);return true;}catch{return false;}});
 await until(()=>f.snapshot().task.state==='completed');assert.equal(f.executed,1);
});
test('cancellation during review clears live activity and never executes the tool',async t=>{
 const f=await fixture(t,{review:true});f.prepare.resolve();f.runtime.send(f.task.id,'Inspect','start');
 await until(()=>!!cards(f)[0]?.activity);f.runtime.cancel(f.task.id);f.assess.resolve();await f.runtime.cancelAndWait(f.task.id);
 assert.equal(f.executed,0);assert.ok(f.snapshot().actions.every(a=>a.state==='cancelled'&&!a.activity));assert.ok(cards(f).every(c=>!c.activity));
});
test('crash recovery records preparation as not started and clears stale activity without replay',async t=>{
 const f=await fixture(t);const run={id:'crashed',taskId:f.task.id,executionId:f.task.executionId,kind:'model',state:'failed',steps:1,createdAt:1,updatedAt:2};f.store.putRun(run);
 f.store.putAction({id:'preparing',taskId:f.task.id,runId:run.id,callId:'call',tool:'phase_fixture',state:'preparing',activity:{source:'fixture-review',label:'Fixture review'},args:{},reason:'Fixture',createdAt:1,updatedAt:2});
 new ActionJournal(f.store).interrupt(run);const action=f.store.action('preparing');assert.equal(action.state,'interrupted');assert.equal(action.activity,undefined);assert.equal(JSON.parse(action.result).execution,'not_started');assert.equal(f.executed,0);
});
test('IDE and Telegram render the common live middleware activity, without inferring it from a tool name',()=>{
 const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),{ConversationCard}=require('../lib/browser/conversation-entry'),{telegramEntry}=require('../lib/node/telegram/render');
 const entry={id:'action',role:'system',kind:'tool',title:'Unrelated tool',status:'Preparing',createdAt:1,blocks:[],actions:[],activity:{source:'custom-review',label:'Custom review'}};
 assert.match(renderToStaticMarkup(React.createElement(ConversationCard,{entry,busy:false,onAction(){},onLink(){}})),/Custom review/);
 assert.match(telegramEntry(entry).join(''),/Custom review/);
 const inactive={...entry,status:'Running',activity:undefined};assert.doesNotMatch(telegramEntry(inactive).join(''),/Custom review/);
});

test('a failed middleware hook clears its activity before publishing the failed action',async t=>{
 const f=await fixture(t,{review:true});f.prepare.resolve();f.runtime.send(f.task.id,'Inspect','start');
 await until(()=>!!cards(f)[0]?.activity);f.assess.reject(new Error('Fixture failure'));await until(()=>f.snapshot().task.state==='completed');
 assert.equal(f.executed,0);assert.ok(f.snapshot().actions.every(a=>a.state==='failed'&&!a.activity));assert.ok(cards(f).every(c=>!c.activity));
});
test('grouped file reads use the same phase priority and never imply a local check',()=>{
 const snapshot={task:{id:'t',executionId:'e',state:'running',title:'Fixture'},messages:[],interactions:[],runs:[],actions:['succeeded','requested','preparing','running'].map((state,i)=>({id:'a'+i,runId:'r',tool:'files_read',state,args:{paths:['file'+i]},createdAt:i,updatedAt:i}))};
 let card=presentConversation(snapshot).entries[0];assert.equal(card.status,'Running');assert.equal(card.activity,undefined);
 snapshot.actions.pop();assert.equal(presentConversation(snapshot).entries[0].status,'Preparing');snapshot.actions.pop();assert.equal(presentConversation(snapshot).entries[0].status,'Queued');
});

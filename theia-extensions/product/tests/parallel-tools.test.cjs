require('reflect-metadata');
const {test}=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs/promises');const path=require('node:path');const os=require('node:os');
const {registerCleanup}=require('./test-cleanup.cjs');
const {ToolRegistry}=require('../lib/node/harness/core/contracts');
const {TaskRuntime}=require('../lib/node/harness/core/runtime');
const {ModelProviderRegistry}=require('../lib/node/harness/core/model-providers');
const {DefaultPolicy,scopeAccess}=require('../lib/node/harness/core/tool-access');
const {OutputSizeLimit}=require('../lib/node/harness/modules/file-tools');
const {SqliteStore}=require('../lib/node/harness/storage/sqlite-store');
const {BoundedToolScheduler}=require('../lib/node/harness/core/tool-scheduler');
const {TaskTiming}=require('../lib/node/harness/core/performance');
const wait=async check=>{const end=Date.now()+5000;while(!check()){if(Date.now()>end)assert.fail('Timed out');await new Promise(r=>setTimeout(r,5));}};
function gate(){let release;const promise=new Promise(resolve=>release=resolve);return{promise,release};}
async function fixture(t,specs,calls){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'gide-parallel-'));registerCleanup(t,()=>fs.rm(root,{recursive:true,force:true}));
 const store=new SqliteStore(path.join(root,'tasks.sqlite'));registerCleanup(t,()=>store.close());
 const registry=new ToolRegistry();for(const spec of specs)registry.register({definition:{name:spec.name,description:'Fixture',parameters:{type:'object',properties:{},required:[],additionalProperties:false}},access:scopeAccess({read:spec.decision||'allow'},undefined,spec.effects||['read']),concurrency:spec.parallel===false?undefined:'parallel-read',turnControl:spec.turnControl,batchControl:spec.batchControl,results:spec.results,prepare:async()=>({scope:'read'}),execute:spec.execute});
 let turn=0;let received;
 const provider={id:'fixture',respond:async(messages)=>{if(turn++===0)return{outcome:'actions',text:'',calls:calls.map((tool,index)=>({id:'c'+index,tool,args:{}})),continuation:calls.map((tool,index)=>({type:'function_call',name:tool,call_id:'c'+index,arguments:'{}'}))};received=messages.filter(m=>m.role==='tool');return{outcome:'message',text:'Done',calls:[]};}};
 const runtime=new TaskRuntime(store,new ModelProviderRegistry([provider]),registry,new DefaultPolicy(),new OutputSizeLimit());registerCleanup(t,async()=>{runtime.shutdown();await new Promise(r=>setTimeout(r,20));});
 const task=runtime.create(root);runtime.send(task.id,'Run fixture','request');return{runtime,store,task,received:()=>received};
}
test('independent reads overlap, mutations are barriers, and results keep call order',async t=>{
 const a=gate(),b=gate(),started=[];let active=0,maximum=0;
 const read=(name,g)=>({name,execute:async()=>{started.push(name);active++;maximum=Math.max(maximum,active);await g.promise;active--;return name;}});
 const f=await fixture(t,[read('first',a),read('second',b),{name:'write',parallel:false,effects:['write'],execute:async()=>{assert.equal(active,0);started.push('write');return'wrote';}}],['first','second','write']);
 await wait(()=>started.length===2);assert.equal(maximum,2);b.release();await new Promise(r=>setTimeout(r,10));assert.deepEqual(started,['first','second']);a.release();
 await wait(()=>f.store.task(f.task.id).state==='completed');assert.deepEqual(started,['first','second','write']);assert.deepEqual(f.received().map(m=>m.callId),['c0','c1','c2']);
 const timings=f.runtime.snapshot(f.task.id).timings;assert.ok(timings.some(x=>x.stage==='model.respond'&&x.count===2));assert.ok(timings.some(x=>x.stage==='tool.execute'&&x.count===3));
});
test('approval gates a whole read group and each call is separately authorized',async t=>{
 const executed=[];const f=await fixture(t,[{name:'first',execute:async()=>{executed.push('first');return'one';}},{name:'second',decision:'ask',execute:async()=>{executed.push('second');return'two';}}],['first','second']);
 await wait(()=>f.store.task(f.task.id).state==='awaiting_approval');assert.deepEqual(executed,[]);
 f.runtime.decide(f.runtime.snapshot(f.task.id).actions.find(a=>a.state==='awaiting_approval').id,true);
 await wait(()=>f.store.task(f.task.id).state==='completed');assert.deepEqual(executed.sort(),['first','second']);assert.ok(f.runtime.snapshot(f.task.id).timings.some(x=>x.stage==='approval.wait'));
});
test('denied calls never execute while allowed independent reads still complete',async t=>{
 const executed=[];const f=await fixture(t,[{name:'allowed',execute:async()=>{executed.push('allowed');return'ok';}},{name:'denied',decision:'deny',execute:async()=>{executed.push('denied');return'bad';}}],['allowed','denied']);
 await wait(()=>f.store.task(f.task.id).state==='completed');assert.deepEqual(executed,['allowed']);assert.match(f.received()[1].text,/blocked by project policy/);
});
test('a multi-mode executor performs its mutating operation sequentially',async t=>{
 let ran=false;const f=await fixture(t,[{name:'unsafe',effects:['write'],execute:async()=>{ran=true;return'bad';}}],['unsafe']);await wait(()=>f.store.task(f.task.id).state==='completed');assert.equal(ran,true);assert.equal(f.received()[0].text,'bad');
});
test('scheduler bounds concurrency and waits for every started call on failure',async()=>{
 const release=gate(),started=gate();let settled=false,active=0,max=0;
 const promise=new BoundedToolScheduler(2).run([0,1,2],{parallelRead:()=>true,prepare:async()=>true,execute:async n=>{active++;max=Math.max(max,active);if(n===0){started.release();throw Error('fixture');}await release.promise;active--;return true;},flush:()=>{}},new AbortController().signal).finally(()=>{settled=true;});
 await started.promise;await new Promise(r=>setTimeout(r,10));assert.equal(settled,false);release.release();await assert.rejects(promise,/fixture/);assert.equal(max,2);
});
test('timing records failures without recording sensitive error text',async()=>{
 const events=[];const timing=new TaskTiming({event:(_t,_r,type,data)=>events.push({type,data})},'task','run');
 await assert.rejects(()=>timing.measure('fixture',async()=>{throw Error('sensitive fixture');}));assert.equal(events[0].data.status,'failed');assert.ok(events[0].data.durationMs>=0);assert.doesNotMatch(JSON.stringify(events),/sensitive/);
});
test('denying a later approval preserves output order across the pause',async t=>{
 const executed=[];const f=await fixture(t,[{name:'first',execute:async()=>{executed.push('first');return'one';}},{name:'second',decision:'ask',execute:async()=>{executed.push('second');return'two';}}],['first','second']);
 await wait(()=>f.store.task(f.task.id).state==='awaiting_approval');f.runtime.decide(f.runtime.snapshot(f.task.id).actions.find(a=>a.state==='awaiting_approval').id,false);
 await wait(()=>f.store.task(f.task.id).state==='completed');assert.deepEqual(executed,['first']);assert.deepEqual(f.received().map(m=>m.callId),['c0','c1']);assert.match(f.received()[1].text,/user denied/);
});
test('stop aborts every parallel tool and no result is sent back to the model',async t=>{
 let started=0,stopped=0;const spec=name=>({name,execute:async(_a,_p,context)=>{started++;await new Promise((resolve,reject)=>context.signal.addEventListener('abort',()=>{stopped++;reject(Error('aborted'));},{once:true}));return'late';}});
 const f=await fixture(t,[spec('first'),spec('second')],['first','second']);await wait(()=>started===2);f.runtime.cancel(f.task.id);await wait(()=>stopped===2);await new Promise(r=>setTimeout(r,25));assert.equal(f.store.task(f.task.id).state,'cancelled');assert.equal(f.received(),undefined);
});
test('policy changes while waiting cannot reuse any prepared batch authorization',async t=>{
 const executed=[];const f=await fixture(t,[{name:'first',execute:async()=>{executed.push('first');return'one';}},{name:'second',decision:'ask',execute:async()=>{executed.push('second');return'two';}}],['first','second']);
 await wait(()=>f.store.task(f.task.id).state==='awaiting_approval');const action=f.runtime.snapshot(f.task.id).actions.find(a=>a.state==='awaiting_approval');
 // The persisted verdict differs from the current policy after an external edit.
 const original=f.runtime.policy.evaluate.bind(f.runtime.policy);f.runtime.policy.evaluate=async(...args)=>({...await original(...args),revision:'changed'});
 f.runtime.decide(action.id,true);await wait(()=>f.store.task(f.task.id).state==='completed');assert.deepEqual(executed,[]);assert.ok(f.received().every(m=>/policy changed/.test(m.text)));
});
test('timing aggregates include older spans outside the latest event page',async t=>{
 const f=await fixture(t,[],[]);await wait(()=>f.store.task(f.task.id).state==='failed');
 for(let index=0;index<130;index++)f.store.event(f.task.id,undefined,'performance.span',{stage:'fixture.history',status:'succeeded',durationMs:2});
 assert.equal(f.store.events(f.task.id).length,100);const summary=f.runtime.snapshot(f.task.id).timings.find(x=>x.stage==='fixture.history');assert.deepEqual(summary,{stage:'fixture.history',count:130,totalMs:260,maxMs:2});
});
test('handler binding preserves implementation scheduling capability',()=>{
 const {HandlerImplementation}=require('../lib/node/harness/implementations/handler');const registry=new ToolRegistry();
 registry.register({definition:{name:'reader',description:'Read',parameters:{}},concurrency:'parallel-read',access:scopeAccess({read:'allow'},()=> 'read',['read']),prepare:async()=>({}),execute:async()=> 'ok'});
 const saved={origin:'builtin',revision:'fixture',tool:{id:'fixture',toolName:'alias',description:'Reader',implementation:{configuration:{handler:'builtin/reader',version:'1',settings:{}}}}};
 assert.equal(new HandlerImplementation(registry).registration(saved).executor.concurrency,'parallel-read');
});
test('a shared reader cannot turn a batch into an undeclared user interaction',async t=>{
 const f=await fixture(t,[{name:'bad_reader',execute:async()=>({kind:'question',question:{text:'unexpected'}})},{name:'reader',execute:async()=> 'ok'}],['bad_reader','reader']);
 await wait(()=>f.store.task(f.task.id).state==='completed');assert.equal(f.runtime.snapshot(f.task.id).interactions.length,0);assert.match(f.received()[0].text,/must return data/);assert.equal(f.received()[1].text,'ok');
});
test('Context index calls opt in and overlap through the same scheduler as file reads',async t=>{
 const {registerMemoryTools}=require('../lib/node/harness/modules/memory-tools');
 const hold=gate();let started=0,turn=0;const registry=new ToolRegistry();
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'gide-context-parallel-'));registerCleanup(t,()=>fs.rm(root,{recursive:true,force:true}));const store=new SqliteStore(path.join(root,'tasks.sqlite'));registerCleanup(t,()=>store.close());
 registerMemoryTools(registry,{memory:{},store,index:async()=>{started++;await hold.promise;return{project:'Fixture',repositories:[]};},analyze:async()=>{throw Error('not called');}});
 assert.equal(registry.get('context_index').concurrency,'parallel-read');assert.equal(registry.get('context_get').concurrency,'parallel-read');assert.equal(registry.get('context_publish').concurrency,undefined);assert.equal(registry.get('context_stage').concurrency,undefined);
 const provider={id:'fixture',respond:async()=>turn++===0?{outcome:'actions',text:'',calls:[0,1].map(n=>({id:'c'+n,tool:'context_index',args:{repository:'',offset:0,query:String(n)}}))}:{outcome:'message',text:'Done',calls:[]}};
 const runtime=new TaskRuntime(store,new ModelProviderRegistry([provider]),registry,new DefaultPolicy(),new OutputSizeLimit());registerCleanup(t,async()=>{hold.release();runtime.shutdown();await new Promise(r=>setTimeout(r,20));});const task=runtime.create(root);runtime.send(task.id,'Read context','fixture');await wait(()=>started===2);hold.release();await wait(()=>store.task(task.id).state==='completed');
});
test('versioned tool loader reuses exact revisions, retries races, and fails closed on unreadable revisions',async()=>{
 const registry=new ToolRegistry();let revision='one',loads=0,unreadable=false,race=false;
 const entry={executor:{definition:{name:'fixture',description:'Fixture',parameters:{}},prepare:async()=>({}),execute:async()=>''},access:scopeAccess({read:'allow'}),module:'fixture',version:'1.0.0'};
 registry.setProjectLoader({revision:async()=>{if(unreadable)throw Error('unreadable');return revision;},load:async()=>{loads++;if(race){race=false;revision='three';}return[entry];}});
 await Promise.all([registry.refreshProject('/project'),registry.refreshProject('/project')]);assert.equal(loads,1);await registry.refreshProject('/project');assert.equal(loads,1);
 revision='two';race=true;await registry.refreshProject('/project');assert.equal(loads,3);await registry.refreshProject('/project');assert.equal(loads,3);
 unreadable=true;await assert.rejects(()=>registry.refreshProject('/project'),/unreadable/);assert.deepEqual(registry.catalog('/project'),[]);unreadable=false;await registry.refreshProject('/project');assert.equal(loads,4);
});

for (const mode of ['success','failure','unmet','denied']) test('ordered barrier '+mode+' controls dependent operations through executor metadata',async t=>{
 const executed=[];const {SafeToolError}=require('../lib/node/harness/modules/file-tools');
 const f=await fixture(t,[{name:'barrier',parallel:false,turnControl:true,batchControl:'ordered-barrier',decision:mode==='denied'?'deny':'allow',results:{outcome:action=>({status:action.result==='unmet'?'failed':'succeeded'})},execute:async()=>{executed.push('barrier');if(mode==='failure')throw new SafeToolError('Prerequisite failed');return mode==='unmet'?'unmet':'ready';}},{name:'dependent',effects:['write'],execute:async()=>{executed.push('dependent');return 'done';}}],['barrier','dependent']);
 await wait(()=>f.store.task(f.task.id).state==='completed');
 assert.deepEqual(executed,mode==='success'?['barrier','dependent']:mode==='denied'?[]:['barrier']);
 assert.equal(f.runtime.snapshot(f.task.id).actions[1].state,mode==='success'?'succeeded':'cancelled');
 assert.deepEqual(f.received().map(m=>m.callId),['c0','c1']);
});
test('non-barrier controls remain sole calls',async t=>{
 let ran=false;const f=await fixture(t,[{name:'report',turnControl:true,execute:async()=>{ran=true;return 'reported';}},{name:'read',execute:async()=> 'read'}],['report','read']);await wait(()=>f.store.task(f.task.id).state==='failed');assert.equal(ran,false);
});

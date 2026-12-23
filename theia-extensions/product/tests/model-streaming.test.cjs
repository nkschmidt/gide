require('reflect-metadata');
const {test}=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs/promises');const os=require('node:os');const path=require('node:path');
const {registerCleanup}=require('./test-cleanup.cjs');
const {OpenAiProvider}=require('../lib/node/harness/modules/openai-provider');
const {ToolRegistry}=require('../lib/node/harness/core/contracts');
const {TaskRuntime}=require('../lib/node/harness/core/runtime');
const {SqliteStore}=require('../lib/node/harness/storage/sqlite-store');
const {ModelProviderRegistry}=require('../lib/node/harness/core/model-providers');
const {DefaultPolicy,scopeAccess}=require('../lib/node/harness/core/tool-access');
const {OutputSizeLimit}=require('../lib/node/harness/modules/file-tools');
const {MemoryModelProgress}=require('../lib/node/harness/core/model-progress');
const wait=async check=>{const end=Date.now()+10000;while(!check()){if(Date.now()>end)assert.fail('Timed out');await new Promise(r=>setTimeout(r,5));}};
function gate(){let release;const promise=new Promise(resolve=>release=resolve);return{promise,release};}
async function fixture(t,respond,tools=new ToolRegistry()){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'gide-model-stream-'));registerCleanup(t,()=>fs.rm(root,{recursive:true,force:true}));
 const store=new SqliteStore(path.join(root,'tasks.sqlite'));registerCleanup(t,()=>store.close());
 const runtime=new TaskRuntime(store,new ModelProviderRegistry([{id:'fixture',respond}]),tools,new DefaultPolicy(),new OutputSizeLimit());registerCleanup(t,async()=>{runtime.shutdown();await new Promise(r=>setTimeout(r,30));});
 const task=runtime.create(root);runtime.send(task.id,'Explain the project','request');return{runtime,store,task};
}
function stream(){let controller;const response=new Response(new ReadableStream({start(value){controller=value;}}));return{response,event:value=>controller.enqueue(new TextEncoder().encode('data: '+JSON.stringify(value)+'\n\n')),close:()=>controller.close()};}
test('OpenAI streams only display text while keeping tool arguments and reasoning private',async()=>{
 const channel=stream(),texts=[];const provider=new OpenAiProvider({streamResponse:async()=>channel.response});let finished=false;
 const result=provider.respond([],[],'',new AbortController().signal,{allowMessage:true},{onText:text=>texts.push(text)}).then(reply=>{finished=true;return reply;});
 channel.event({type:'response.reasoning_text.delta',delta:'private reasoning'});channel.event({type:'response.function_call_arguments.delta',delta:'private arguments'});
 channel.event({type:'response.output_text.delta',output_index:0,content_index:0,delta:'При'});await wait(()=>texts.length===1);assert.deepEqual(texts,['При']);assert.equal(finished,false);
 channel.event({type:'response.output_text.delta',output_index:0,content_index:0,delta:'вет'});await wait(()=>texts.length===2);assert.equal(texts[1],'Привет');
 channel.event({type:'response.completed',response:{status:'completed',output:[{type:'message',content:[{type:'output_text',text:'Привет'}]}]}});channel.close();assert.equal((await result).text,'Привет');assert.doesNotMatch(texts.join(''),/private/);
});
test('previews are visible before completion but enter canonical history exactly once after validation',async t=>{
 const hold=gate();let observer,policy,instructions;
 const f=await fixture(t,async(_messages,_tools,prompt,_signal,p,events)=>{observer=events;policy=p;instructions=prompt;events.onText('A partial');await hold.promise;return{outcome:'message',text:'The complete answer.',calls:[]};});
 await wait(()=>f.runtime.snapshot(f.task.id).response?.text==='A partial');assert.equal(f.store.messageRecords(f.task.id).filter(m=>m.role==='assistant').length,0);assert.equal(f.runtime.snapshot(f.task.id).actions.length,0);
 observer.onText('A revised partial');assert.equal(f.runtime.snapshot(f.task.id).response.text,'A revised partial');assert.equal(policy.responseStyle,'concise');assert.match(instructions,/Expand for requested detail/);
 assert.equal(f.runtime.snapshot(f.task.id).timings.find(x=>x.stage==='model.first_text').count,1);
 hold.release();await wait(()=>f.store.task(f.task.id).state==='completed');assert.equal(f.runtime.snapshot(f.task.id).response,undefined);assert.deepEqual(f.store.messageRecords(f.task.id).filter(m=>m.role==='assistant').map(m=>m.text),['The complete answer.']);
});
test('streamed text cannot execute a tool or grant approval before a completed reply',async t=>{
 const hold=gate();const registry=new ToolRegistry();let executed=0,turn=0;
 registry.register({definition:{name:'operation',description:'Fixture',parameters:{}},access:scopeAccess({execute:'ask'},()=> 'execute',['execute']),prepare:async()=>({}),execute:async()=>{executed++;return'ok';}});
 const f=await fixture(t,async(_m,_t,_i,_s,_p,events)=>{if(turn++===0){events.onText('Run this operation');await hold.promise;return{outcome:'actions',text:'Run this operation',calls:[{id:'call',tool:'operation',args:{}}]};}return{outcome:'message',text:'Done',calls:[]};},registry);
 await wait(()=>!!f.runtime.snapshot(f.task.id).response?.text);assert.equal(executed,0);assert.equal(f.runtime.snapshot(f.task.id).actions.length,0);hold.release();
 await wait(()=>f.store.task(f.task.id).state==='awaiting_approval');assert.equal(executed,0);const action=f.runtime.snapshot(f.task.id).actions[0];f.runtime.decide(action.id,true);await wait(()=>f.store.task(f.task.id).state==='completed');assert.equal(executed,1);
});
test('stop retains an explicitly interrupted preview and rejects late stream updates',async t=>{
 const hold=gate();let observer;
 const f=await fixture(t,async(_m,_t,_i,_s,_p,events)=>{observer=events;events.onText('Partial');await hold.promise;events.onText('Late');return{outcome:'message',text:'Late final',calls:[]};});
 await wait(()=>!!f.runtime.snapshot(f.task.id).response?.text);f.runtime.cancel(f.task.id);observer.onText('Ignored');assert.equal(f.runtime.snapshot(f.task.id).response.state,'interrupted');assert.equal(f.runtime.snapshot(f.task.id).response.text,'Partial');hold.release();await new Promise(r=>setTimeout(r,30));assert.equal(f.store.task(f.task.id).state,'cancelled');assert.equal(f.store.messageRecords(f.task.id).filter(m=>m.role==='assistant').length,0);
});
test('failed streams are never replayed to the model as completed assistant messages',async t=>{
 let turn=0;const f=await fixture(t,async(messages,_t,_i,_s,_p,events)=>{if(turn++===0){events.onText('Unverified partial');throw Error('fixture failure');}assert.ok(!messages.some(m=>m.text.includes('Unverified partial')));return{outcome:'message',text:'Recovered.',calls:[]};});
 await wait(()=>f.store.task(f.task.id).state==='failed');assert.equal(f.runtime.snapshot(f.task.id).response.state,'interrupted');f.runtime.resume(f.task.id);await wait(()=>f.store.task(f.task.id).state==='completed');assert.equal(f.runtime.snapshot(f.task.id).response,undefined);
});
test('stream previews are bounded, isolated, and cannot be overwritten by an older turn',()=>{
 const progress=new MemoryModelProgress();const old=progress.begin('task','one');progress.text('task',old.id,'old');const current=progress.begin('task','two');assert.equal(progress.text('task',old.id,'late'),false);assert.equal(progress.text('task',current.id,'x'.repeat(100001)),false);progress.text('task',current.id,'current');const snapshot=progress.get('task');snapshot.text='tampered';assert.equal(progress.get('task').text,'current');assert.equal(progress.get('other'),undefined);progress.finish('task',old.id);assert.equal(progress.get('task').id,current.id);
});

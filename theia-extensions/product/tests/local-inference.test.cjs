const {test}=require('node:test'),assert=require('node:assert/strict');
const {LocalInferenceCoordinator,observeLocalInference,LocalModelOutputError}=require('../lib/node/harness/core/local-inference');
const {OllamaJsonModel}=require('../lib/node/harness/modules/ollama-json-model');
const {LocalScriptReviewer}=require('../lib/node/harness/modules/local-script-review');
const gate=()=>{let resolve,reject;const promise=new Promise((r,j)=>{resolve=r;reject=j;});return{promise,resolve,reject};};
const observer=()=>{const spans=[],metrics=[];return{spans,metrics,record:(stage,durationMs)=>spans.push({stage,durationMs}),metric:(name,value)=>metrics.push({name,...value}),measure:async(_stage,invoke)=>invoke()};};
async function until(check){for(let n=0;n<100;n++){if(check())return;await new Promise(r=>setTimeout(r,5));}assert.fail('Expected inference state');}
const response=(content,extra={})=>new Response(JSON.stringify({done:true,done_reason:'stop',message:{content:JSON.stringify(content)},load_duration:1000000,prompt_eval_duration:2000000,eval_duration:5000000,total_duration:9000000,prompt_eval_count:12,eval_count:20,...extra}));
function client(generate,configuration={}){return new OllamaJsonModel({model:'fixture:base',coordinator:new LocalInferenceCoordinator(),request:async(url,request)=>String(url).endsWith('/api/tags')?new Response(JSON.stringify({models:[{name:configuration.model||'fixture:base'}]})):generate(JSON.parse(request.body),request.signal),...configuration});}

test('provider-neutral coordination shares exact requests and independent cancellation never aborts another observer',async()=>{
 const coordinator=new LocalInferenceCoordinator(),released=gate(),first=new AbortController(),second=new AbortController();let calls=0,underlying;
 const operation=async signal=>{calls++;underlying=signal;return released.promise;};
 const a=coordinator.run('same','gpu',first.signal,operation),b=coordinator.run('same','gpu',second.signal,operation);
 await until(()=>calls===1);first.abort();await assert.rejects(a,e=>e.name==='AbortError');assert.equal(underlying.aborted,false);
 released.resolve({answer:'retained'});assert.deepEqual(await b,{answer:'retained'});assert.equal(calls,1);
 const cached=await coordinator.run('same','gpu',new AbortController().signal,()=>assert.fail('Cache missed'));cached.answer='mutated';assert.deepEqual(await coordinator.run('same','gpu',new AbortController().signal,()=>assert.fail()),{answer:'retained'});
});
test('all observers cancelling aborts shared inference and a later request cannot join that abandoned work',async()=>{
 const coordinator=new LocalInferenceCoordinator(),controller=new AbortController();let underlying,calls=0;
 const first=coordinator.run('same','gpu',controller.signal,async signal=>{underlying=signal;calls++;return new Promise((_r,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));});
 await until(()=>calls===1);controller.abort();await assert.rejects(first);await until(()=>underlying.aborted);
 assert.equal(await coordinator.run('same','gpu',new AbortController().signal,async()=>{calls++;return 'new';}),'new');assert.equal(calls,2);
});
test('different requests serialize their shared resource and report actual client queue wait',async()=>{
 const coordinator=new LocalInferenceCoordinator(),released=gate(),signal=new AbortController().signal,a=observer(),b=observer();let active=0,maximum=0;
 const run=async value=>{active++;maximum=Math.max(maximum,active);if(value===1)await released.promise;active--;return value;};
 const first=coordinator.run('a','gpu',signal,()=>run(1),a),second=coordinator.run('b','gpu',signal,()=>run(2),b);
 await new Promise(r=>setTimeout(r,20));assert.equal(b.spans.length,0);released.resolve();await Promise.all([first,second]);assert.equal(maximum,1);assert.ok(b.spans.find(s=>s.stage==='local.queue').durationMs>=15);
});
test('a queued cancellation does not call the provider or strand the next request',async()=>{
 const coordinator=new LocalInferenceCoordinator(),released=gate(),signal=new AbortController().signal,abort=new AbortController();
 const first=coordinator.run('first','gpu',signal,()=>released.promise),second=coordinator.run('second','gpu',abort.signal,()=>assert.fail('Cancelled queued call ran'));
 abort.abort();await assert.rejects(second);released.resolve('first');await first;assert.equal(await coordinator.run('third','gpu',signal,async()=> 'third'),'third');
});
test('Ollama reports loading, input, decoding, residuals and tokens without storing prompts or output',async()=>{
 const timing=observer(),model=client(async body=>{assert.equal(body.think,false);assert.equal(body.options.num_predict,400);return response({secret:'SECRET-OUTPUT'});});
 assert.deepEqual(await observeLocalInference(timing,()=>model.json('SECRET-PROMPT','SECRET-INPUT',new AbortController().signal,{maxTokens:400})),{secret:'SECRET-OUTPUT'});
 for(const name of ['local.queue','local.request','local.load','local.prefill','local.decode','local.runtime_other','local.transport_wait'])assert.ok(timing.spans.some(s=>s.stage===name));
 const usage=timing.metrics.find(m=>m.name==='local.inference');assert.equal(usage.inputTokens,12);assert.equal(usage.outputTokens,20);assert.equal(usage.generationMs,5);assert.equal(usage.status,'succeeded');assert.ok(!JSON.stringify(timing).includes('SECRET'));
});
test('model identity participates in cache keys and cache hits still honor cancelled observers',async()=>{
 let calls=0;const shared=new LocalInferenceCoordinator(),generate=async body=>{calls++;return response({model:body.model});},a=client(generate,{coordinator:shared}),b=client(generate,{coordinator:shared,model:'fixture:4b'}),signal=new AbortController().signal;
 await a.json('instruction','input',signal);await b.json('instruction','input',signal);const timing=observer();await observeLocalInference(timing,()=>a.json('instruction','input',signal));assert.equal(calls,2);assert.deepEqual(timing.metrics,[{name:'local.cache',decision:'hit'}]);
 const controller=new AbortController();controller.abort();await assert.rejects(()=>a.json('instruction','input',controller.signal));assert.equal(calls,2);
});
test('failed or truncated inference is recorded, never cached and cannot silently become a valid assessment',async()=>{
 let calls=0;const model=client(async()=>{calls++;return response({}, {done_reason:'length'});}),timing=observer(),signal=new AbortController().signal;
 await assert.rejects(()=>observeLocalInference(timing,()=>model.json('i','d',signal)),LocalModelOutputError);await assert.rejects(()=>model.json('i','d',signal),LocalModelOutputError);assert.equal(calls,2);assert.equal(timing.metrics.find(m=>m.name==='local.inference').status,'invalid');assert.ok(timing.metrics.some(m=>m.name==='local.validation'&&m.reason==='protocol'));
});
test('one correction retry is visible separately and a valid dangerous result does not trigger a second opinion',async()=>{
 let calls=0;const timing=observer(),reviewer=new LocalScriptReviewer({id:'fixture:4b',json:async()=>++calls===1?{}:{findings:[{code:'destructive',evidence:'DROP DATABASE data',message:'Deletes the database.'}],summary:'Database deletion.'}});
 const result=await observeLocalInference(timing,()=>reviewer.assess('DROP DATABASE data',new AbortController().signal));assert.equal(calls,2);assert.equal(result.model,'fixture:4b');assert.equal(result.findings.length,1);assert.equal(timing.metrics.filter(m=>m.name==='local.retry').length,1);
});
test('per-task SQLite usage and the Timing UI report local inference separately from provider usage',async t=>{
 const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),{SqliteStore}=require('../lib/node/harness/storage/sqlite-store'),{TaskTiming}=require('../lib/node/harness/core/performance'),React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),{TaskTimings}=require('../lib/browser/task-timings');
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'gide-local-usage-')),store=new SqliteStore(path.join(root,'tasks.sqlite'));t.after(async()=>{store.close();await fs.rm(root,{recursive:true,force:true});});store.putTask({id:'task',title:'Fixture',projectPath:root,providerId:'fixture',state:'idle',draft:'',createdAt:1,updatedAt:1});const timing=new TaskTiming(store,'task');
 timing.metric('local.inference',{model:'fixture:4b',status:'succeeded',inputTokens:100,outputTokens:20,generationMs:1000});timing.metric('local.inference',{model:'fixture:4b',status:'invalid'});timing.metric('local.cache',{decision:'hit'});timing.metric('local.cache',{decision:'joined'});timing.metric('local.retry',{attempt:2});timing.metric('local.validation',{reason:'schema'});
 const usage=store.localInferenceUsage('task');assert.equal(usage.requests,2);assert.equal(usage.failures,1);assert.equal(usage.cacheHits,1);assert.equal(usage.coalesced,1);assert.equal(usage.retries,1);assert.deepEqual(usage.rejected,[{reason:'schema',count:1}]);assert.equal(store.modelUsage('task').calls,0);
 const html=renderToStaticMarkup(React.createElement(TaskTimings,{timings:[{stage:'local.decode',count:1,totalMs:1000,maxMs:1000}],localUsage:usage}));assert.match(html,/Local output generation/);assert.match(html,/20.0.*output tokens\/s/);assert.match(html,/not an exact measurement of the server queue/);
});

test('cached assessments never reuse Ask authorization: identical actions still need separate approvals',async t=>{
 const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),{SqliteStore}=require('../lib/node/harness/storage/sqlite-store'),{TaskRuntime}=require('../lib/node/harness/core/runtime'),{ToolRegistry}=require('../lib/node/harness/core/contracts'),{ModelProviderRegistry}=require('../lib/node/harness/core/model-providers'),{DefaultPolicy,OutputSizeLimit}=require('../lib/node/harness/modules/file-tools'),{LocalModelReviewMiddleware}=require('../lib/node/harness/middleware/local-model-review'),{scriptedProvider}=require('./scripted-provider.cjs');
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'gide-shared-approval-')),store=new SqliteStore(path.join(root,'tasks.sqlite')),tools=new ToolRegistry();let generated=0,executed=0,turns=0;
 const model=client(async()=>{generated++;return response({findings:[],summary:'Ordinary read.'});});tools.middleware.register(new LocalModelReviewMiddleware(new LocalScriptReviewer(model)));
 tools.register({definition:{name:'shared_fixture',description:'Read fixture',parameters:{}},middleware:[{id:'local-model-review',configuration:{inputArgument:'script'}}],access:{categories:[{id:'read',label:'Read',defaultDecision:'ask'}],classify:()=> 'read',analyze:()=>({category:'read',effects:['read']})},prepare:async()=>({review:{repository:'sample'}}),execute:async()=>{executed++;return 'Read';}});
 const runtime=new TaskRuntime(store,new ModelProviderRegistry([scriptedProvider({id:'fixture',respond:async()=>++turns===1?{text:'Read twice',calls:[{id:'a',tool:'shared_fixture',args:{script:'printf hello'}},{id:'b',tool:'shared_fixture',args:{script:'printf hello'}}]}:{text:'Done',calls:[]}})]),tools,new DefaultPolicy(),new OutputSizeLimit()),task=runtime.create(root);
 t.after(async()=>{await runtime.cancelAndWait(task.id);runtime.shutdown();store.close();await fs.rm(root,{recursive:true,force:true});});runtime.send(task.id,'Read fixture','start');
 await until(()=>runtime.snapshot(task.id).task.state==='awaiting_approval');const first=runtime.snapshot(task.id).actions[0];assert.equal(executed,0);
 await until(()=>{try{runtime.decide(first.id,true);return true;}catch{return false;}});await until(()=>runtime.snapshot(task.id).actions[1]?.state==='awaiting_approval');
 const second=runtime.snapshot(task.id).actions[1];assert.equal(generated,1);assert.equal(executed,1);assert.equal(store.approvals(first.id)[0].state,'approved');assert.equal(store.approvals(second.id)[0].state,'pending');assert.notEqual(store.approvals(first.id)[0].id,store.approvals(second.id)[0].id);
 assert.equal(store.localInferenceUsage(task.id).cacheHits,1);
 await until(()=>{try{runtime.decide(second.id,false);return true;}catch{return false;}});await until(()=>runtime.snapshot(task.id).task.state==='completed');assert.equal(executed,1);
});

test('compact review schema has no unused metadata and rejects extra model fields',async()=>{
 const {scriptAssessmentSchema}=require('../lib/node/harness/modules/local-script-review');assert.deepEqual(scriptAssessmentSchema.required,['findings','summary']);
 let calls=0;await assert.rejects(()=>new LocalScriptReviewer({id:'fixture',json:async()=>{calls++;return{findings:[],summary:'Invalid extra field',extra:'ignored?'};}}).assess('printf hello',new AbortController().signal),/after correction/);assert.equal(calls,2);
});

test('trusted examples precede the actual input and changing an example invalidates shared inference identity',async()=>{
 let calls=0;const model=client(async body=>{calls++;assert.deepEqual(body.messages.map(m=>m.role),['system','user','assistant','user']);assert.equal(body.messages.at(-1).content,'ACTUAL-INPUT');return response({ok:true});});
 const signal=new AbortController().signal;
 await model.json('SYSTEM','ACTUAL-INPUT',signal,{examples:[{input:'EXAMPLE',output:{ok:false}}]});
 await model.json('SYSTEM','ACTUAL-INPUT',signal,{examples:[{input:'DIFFERENT',output:{ok:false}}]});assert.equal(calls,2);
 await assert.rejects(()=>model.json('SYSTEM','ACTUAL-INPUT',signal,{examples:Array.from({length:9},()=>({input:'x',output:{}}))}),/examples/);assert.equal(calls,2);
});

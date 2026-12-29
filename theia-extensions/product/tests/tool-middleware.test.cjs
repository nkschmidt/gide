const {test}=require('node:test');const assert=require('node:assert/strict');
const {ToolMiddlewareRegistry,ToolMiddlewarePipeline}=require('../lib/node/harness/core/tool-middleware');const {LocalModelReviewMiddleware}=require('../lib/node/harness/middleware/local-model-review');const {ToolRegistry}=require('../lib/node/harness/core/contracts');
const binding={id:'local-model-review',configuration:{inputArgument:'payload'}};
const assessment={findings:[],summary:'Fixture review',model:'fake'};
const context=()=>({projectPath:'/project',taskId:'task',signal:new AbortController().signal});
function fixture(reviewer={assess:async()=>assessment}){const registry=new ToolMiddlewareRegistry();registry.register(new LocalModelReviewMiddleware(reviewer));return{registry,pipeline:new ToolMiddlewarePipeline(registry)};}
function tool(execute,middleware=[binding]){return{middleware,definition:{name:'unrelated_tool',description:'No Shell dependency.',parameters:{}},access:{categories:[{id:'run',label:'Run',defaultDecision:'allow'}],classify:()=> 'run'},prepare:async()=>({review:{kind:'fixture'}}),execute};}
const policy=(decision='allow')=>({decision,revision:'one',category:'run'});
test('enrolled tools use authoritative preflight checks independent of their names and leave output unchanged',async()=>{
 let calls=0;const f=fixture({assess:async()=>{calls++;return assessment;},redact:async()=>assert.fail('No post-execution call')});const item=tool(async()=>JSON.stringify({output:'UNEXPECTED-FIXTURE',state:'passed'}));const plan=await f.pipeline.prepare(item,{payload:'echo hi'},context());
 assert.equal(f.pipeline.requiresApproval(item),false);assert.equal(f.pipeline.policy(item,policy(),plan.assessments).decision,'allow');
 const shown=f.pipeline.review(item,plan.review,policy(),plan.assessments);assert.equal(shown.outputHandling,'preflight-only');
 assert.match(await f.pipeline.execute(item,{},plan.prepared,context(),plan.assessments),/UNEXPECTED-FIXTURE/);assert.equal(calls,1);
});
test('preflight constraints preserve Deny/Ask and explain mandatory approval with concrete reasons',async()=>{
 const f=fixture(),item=tool(async()=> 'ok'),ordinary=await f.pipeline.prepare(item,{payload:'echo hi'},context());assert.equal(f.pipeline.policy(item,policy(),ordinary.assessments).decision,'allow');assert.equal(f.pipeline.policy(item,policy('deny'),ordinary.assessments).decision,'deny');assert.equal(f.pipeline.policy(item,policy('ask'),ordinary.assessments).decision,'ask');
 for(const code of ['sensitive-output','secret-access','production-change','destructive','external-transfer','privilege-escalation']){const f=fixture({assess:async()=>({...assessment,findings:[{code,evidence:'dangerous operation',message:'Concrete dangerous action.'}]})});const item=tool(async()=> 'ok'),plan=await f.pipeline.prepare(item,{payload:'dangerous operation'},context());const verdict=f.pipeline.policy(item,policy(),plan.assessments);assert.equal(verdict.decision,'ask');assert.ok(verdict.reasons.some(reason=>reason.code===code&&reason.source==='local-model-review'&&reason.message.includes('dangerous operation')));assert.deepEqual(f.pipeline.review(item,plan.review,verdict,plan.assessments).approvalReasons,verdict.reasons);}
});
test('an empty concrete-finding assessment never weakens Ask or Deny and does not add approval to Allow',async()=>{
 const f=fixture(),item=tool(async()=> 'okay'),plan=await f.pipeline.prepare(item,{payload:'echo hi'},context());
 for(const decision of ['allow','ask','deny'])assert.equal(f.pipeline.policy(item,policy(decision),plan.assessments).decision,decision);
});
test('findings must have exact input evidence and a bounded concrete explanation',async()=>{
 for(const finding of [{code:'destructive',evidence:'invented',message:'Deletes data.'},{code:'unknown',evidence:'run',message:'Unknown code.'},{code:'destructive',evidence:'run',message:''},{code:'destructive',evidence:'',message:'Deletes data.'}]){
  const f=fixture({assess:async()=>({...assessment,findings:[finding]})});await assert.rejects(()=>f.pipeline.prepare(tool(async()=> 'no'),{payload:'run local code'},context()),/invalid or ungrounded/);
 }

});
test('missing, duplicate or version-mismatched preflight checks are rejected rather than inferred from presentation',async()=>{
 const f=fixture(),item=tool(async()=> 'ok'),plan=await f.pipeline.prepare(item,{payload:'echo hi'},context());
 for(const checks of [undefined,[],[...plan.assessments,...plan.assessments],[{...plan.assessments[0],version:'0.0.1'}]]){assert.throws(()=>f.pipeline.policy(item,policy(),checks),/assessment is missing or changed/);await assert.rejects(()=>f.pipeline.execute(item,{},plan.prepared,context(),checks),/assessment is missing or changed/);}
 plan.review.assessment={...assessment,summary:'Presentation-only change'};assert.equal(f.pipeline.policy(item,policy(),plan.assessments).decision,'allow');
});
test('tools without middleware do not invoke local inference or acquire review settings',async()=>{
 const f=fixture({assess:async()=>assert.fail('Must not run')});const item=tool(async()=> 'normal output',[]),plan=await f.pipeline.prepare(item,{},context());assert.deepEqual(plan.assessments,[]);assert.equal(f.pipeline.policy(item,policy(),plan.assessments).decision,'allow');assert.equal(await f.pipeline.execute(item,{},plan.prepared,context(),plan.assessments),'normal output');
});
test('middleware hooks compose, policy can only tighten, and results unwind in reverse order',async()=>{
 const registry=new ToolMiddlewareRegistry(),seen=[];for(const id of ['one','two'])registry.register({id,version:'1.0.0',validate:()=>{},assess:async(args,prepared)=>{args.value='detached';prepared.target='detached';seen.push(id+':assess');return{checked:true};},policy:()=>({decision:id==='one'?'ask':'allow',reasons:id==='one'?[{code:'needs-review',message:'Explicit fixture review is required.'}]:[]}),prepareReview:async()=>seen.push(id+':prepared'),review:()=>seen.push(id+':review'),beforeExecute:async()=>seen.push(id+':before'),result:async value=>{seen.push(id+':result');return value;}});
 const pipeline=new ToolMiddlewarePipeline(registry),item=tool(async()=>{seen.push('execute');return 'ok';},[{id:'one',configuration:{}},{id:'two',configuration:{}}]);item.prepare=async()=>({target:'original'});const args={value:'original'},plan=await pipeline.prepare(item,args,context());assert.deepEqual(args,{value:'original'});assert.equal(plan.prepared.target,'original');assert.equal(pipeline.policy(item,policy(),plan.assessments).decision,'ask');assert.equal(pipeline.policy(item,policy('deny'),plan.assessments).decision,'deny');pipeline.review(item,plan.review,policy(),plan.assessments);await pipeline.execute(item,args,plan.prepared,context(),plan.assessments);assert.deepEqual(seen,['one:assess','two:assess','one:prepared','two:prepared','one:review','two:review','one:before','two:before','execute','two:result','one:result']);
});
test('bindings and middleware versions participate in authorization and missing installations fail closed',async()=>{
 const f=fixture(),item=tool(async()=> 'ok');const first=f.pipeline.policyRevision(item,'policy');item.middleware=[{...binding,configuration:{inputArgument:'anotherPayload'}}];assert.notEqual(first,f.pipeline.policyRevision(item,'policy'));assert.equal(f.pipeline.policyRevision(tool(async()=>'',[]),'plain-policy'),'plain-policy');await assert.rejects(()=>new ToolMiddlewarePipeline(new ToolMiddlewareRegistry()).prepare(item,{},context()),/not installed/);assert.throws(()=>f.registry.resolve({...item,middleware:[binding,binding]}),/Invalid/);
 const tools=new ToolRegistry();tools.middleware.register(new LocalModelReviewMiddleware());tools.registerModule({id:'fixture.module',version:'1.0.0',register:registry=>registry.register(item)});assert.deepEqual(tools.catalog()[0].access.categories[0],{id:'run',label:'Run',defaultDecision:'allow'});
});
test('preflight sends bounded environment names and sensitivity metadata, never resolved values',async()=>{
 let received;const f=fixture({assess:async(_input,_signal,metadata)=>{received=metadata;return assessment;}});const c={...context(),environment:{id:'env',revision:'one',name:'Production',variables:['KUBECONFIG','API_TOKEN'],hasSecrets:true,values:{API_TOKEN:'not-for-inference'}}};await f.pipeline.prepare(tool(async()=> 'ok'),{payload:'echo hi'},c);assert.equal(received.environment.name,'Production');assert.deepEqual(received.environment.variables,['KUBECONFIG','API_TOKEN']);assert.ok(!JSON.stringify(received).includes('not-for-inference'));
});

test('raw preflight output requires a declared assessor and policy; bounded environment metadata cannot create an approval reason by itself',async()=>{
 const registry=new ToolMiddlewareRegistry();assert.throws(()=>registry.register({id:'invalid',version:'1.0.0',policy:()=>({decision:'allow',reasons:[]}),validate:()=>{}}),/requires an assessment/);
 const f=fixture(),item=tool(async()=> 'okay');const plan=await f.pipeline.prepare(item,{payload:'echo hi'},{...context(),environment:{id:'env',revision:'one',name:'Test',variables:Array.from({length:20},(_,n)=>'VAR_'+n),hasSecrets:false}});assert.ok(!('uncertain' in plan.assessments[0].data));assert.equal(f.pipeline.policy(item,policy(),plan.assessments).decision,'allow');
});

test('mandatory checks must explain Ask or Deny and cannot attach unrelated metadata to reasons',async()=>{
 for(const verdict of [{decision:'ask',reasons:[]},{decision:'allow',reasons:[{code:'unknown',message:'Unknown'}]},{decision:'ask',reasons:[{code:'unknown',message:'Unknown',privateData:'not allowed'}]}]){
  const registry=new ToolMiddlewareRegistry();registry.register({id:'invalid-check',version:'1.0.0',validate:()=>{},assess:async()=>({}),policy:()=>verdict});const pipeline=new ToolMiddlewarePipeline(registry),item=tool(async()=> 'no',[{id:'invalid-check',configuration:{}}]),plan=await pipeline.prepare(item,{},context());assert.throws(()=>pipeline.policy(item,policy(),plan.assessments),/Invalid tool preflight policy/);
 }
});

test('the local model activity wraps only the actual assessor hook, including failure cleanup',async()=>{
 let active;const f=fixture({assess:async()=>{assert.equal(active,'Local review');return assessment;}});
 const ctx={...context(),activity:{during:async(activity,invoke)=>{active=activity.label;try{return await invoke();}finally{active=undefined;}}}};
 const item=tool(async()=>{assert.equal(active,undefined);return 'Done';});const plan=await f.pipeline.prepare(item,{payload:'echo hi'},ctx);
 assert.equal(active,undefined);await f.pipeline.execute(item,{payload:'echo hi'},plan.prepared,ctx,plan.assessments);assert.equal(active,undefined);
 const broken=fixture({assess:async()=>{assert.equal(active,'Local review');throw Error('Fixture failure');}});
 await assert.rejects(broken.pipeline.prepare(item,{payload:'echo hi'},ctx),/Fixture failure/);assert.equal(active,undefined);
});

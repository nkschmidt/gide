const {test}=require('node:test');const assert=require('node:assert/strict');
const {materializeSteps,reopenStep,nextUnresolvedStep,resultInputs,resultIsCurrent,transitionPhase}=require('../lib/node/harness/core/workflow-machine');
const {workflowIssues}=require('../lib/common/workflow-service');
const step=(id,dependsOn)=>({id,title:id,instructions:'Do work.',tools:[],definitionOfReady:[],definitionOfDone:[],approval:false,enabled:true,...(dependsOn===undefined?{}:{dependsOn})});
const result=(stepId,revision,inputs={})=>({stepId,revision,inputs,summary:stepId,ready:[],done:[],artifacts:[]});
const run=()=>({id:'any-process',name:'Any process',definitionRevision:1,steps:materializeSteps([step('a'),step('b'),step('independent',[]),step('review',['b'])]),index:3,phase:'review',revision:6,results:[result('a',1),result('b',2,{a:1}),result('independent',3)],pending:result('review',6,{b:2}),state: {'repository-work': {repo:{branch:'feature',base:'main',head:'base'}}},waitingFor:'approval'});
test('rework invalidates the dependency closure, preserves independent results and real effects, and archives reports',()=>{
 const workflow=run();const branches=structuredClone(workflow.state);
 const change=reopenStep(workflow,'b','Adjust an implementation detail.');assert.deepEqual(change.invalidated,['b','review']);assert.deepEqual(workflow.results.map(x=>x.stepId),['a','independent']);assert.deepEqual(workflow.history.map(x=>x.result.stepId),['b','review']);assert.deepEqual(workflow.state,branches);assert.equal(workflow.phase,'active');assert.equal(workflow.pending,undefined);assert.equal(workflow.waitingFor,undefined);
 assert.deepEqual(resultInputs(workflow),{a:1});workflow.results.push(result('b',8,{a:1}));assert.equal(nextUnresolvedStep(workflow),3);assert.equal(resultIsCurrent(workflow,result('review',9,{b:2})),true);assert.equal(resultIsCurrent(workflow,result('review',10,{b:8})),true);
});
test('disabled steps expand dependencies; implicit order remains sequential and explicit independent steps stay independent',()=>{
 const definitions=[step('a'),{...step('disabled'),enabled:false},step('c'),step('other',[])];const materialized=materializeSteps(definitions);
 assert.deepEqual(materialized.map(x=>x.id),['a','c','other']);assert.deepEqual(materialized[1].dependsOn,['a']);assert.deepEqual(materialized[2].dependsOn,[]);
});
test('illegal transitions and unconfigured or forward rework leave workflow data unchanged',()=>{
 for(const target of ['missing','review']){const workflow=run();workflow.steps[3].reworkTargets=['b'];const original=JSON.stringify(workflow);assert.throws(()=>reopenStep(workflow,target,'Change'));assert.equal(JSON.stringify(workflow),original);}
 const workflow=run();workflow.phase='completed';assert.throws(()=>transitionPhase(workflow,'start'));assert.throws(()=>transitionPhase(workflow,'reopen'));assert.throws(()=>reopenStep(workflow,'a','Change'));
 const draft=run();draft.phase='draft';const original=JSON.stringify(draft);assert.throws(()=>reopenStep(draft,'a','Change'));assert.equal(JSON.stringify(draft),original);
});
test('definition validation rejects cycles, future or missing dependencies and forward transitions',()=>{
 for(const definitions of [[step('a',['b']),step('b')],[step('a'),step('b',['b'])],[step('a'),{...step('b'),reworkTargets:['missing']}],[{...step('a'),reworkTargets:['b']},step('b')]])assert.ok(workflowIssues(definitions).length>0);
 assert.deepEqual(workflowIssues([step('a'),{...step('b'),reworkTargets:['a']}]),[]);
});
test('an approval-required result cannot satisfy dependencies until approved',()=>{
 const workflow=run();workflow.steps[0].approval=true;assert.equal(resultIsCurrent(workflow,workflow.results[0]),false);workflow.results[0].approvedAt=1;assert.equal(resultIsCurrent(workflow,workflow.results[0]),true);
});

test('artifact-bound descendants retain exact approvals after unchanged output revalidation, while report and artifact changes invalidate their consumers',()=>{
 const plan={...step('plan'),outputs:['report','artifacts'],approval:true};
 const workflow={steps:materializeSteps([plan,{...step('implementation',['plan']),inputBindings:{plan:['artifacts']}},step('review',['implementation']),step('finish')]),index:3,phase:'active',revision:4,results:[],state:{}};
 const original={...result('plan',1),artifacts:[{path:'plan.md',digest:'same-plan'}],approvedAt:1};
 workflow.results=[original,result('implementation',2,{plan:1}),{...result('review',3,{implementation:2}),approvedAt:123}];workflow.steps[2].approval=true;
 const approval=structuredClone(workflow.results[2]);reopenStep(workflow,'plan','Clarify the report without changing the plan.');
 assert.equal(resultIsCurrent(workflow,workflow.results[1]),false);
 workflow.results.push({...structuredClone(original),revision:6,summary:'A clearer report.',approvedAt:456});
 assert.equal(resultIsCurrent(workflow,workflow.results.find(item=>item.stepId==='review')),true);assert.deepEqual(workflow.results.find(item=>item.stepId==='review'),approval);assert.equal(nextUnresolvedStep(workflow),3);
 workflow.results.find(item=>item.stepId==='plan').artifacts[0].digest='changed-plan';assert.equal(resultIsCurrent(workflow,workflow.results.find(item=>item.stepId==='review')),false);
});
test('provider output changes invalidate checks even with identical report text; missing receipts fail closed',()=>{
 const workflow={steps:materializeSteps([{...step('source'),outputs:['report','source-view']},{...step('verify',['source']),inputBindings:{source:['source-view']}}]),index:1,phase:'active',revision:4,state:{},results:[]};
 const old={...result('source',1),observations:{'source-view':{fingerprint:'trusted-old'}}};workflow.history=[{result:old}];workflow.results=[{...old,revision:3},result('verify',2,{source:1})];
 assert.equal(resultIsCurrent(workflow,workflow.results[1]),true);workflow.results[0].observations={'source-view':{fingerprint:'trusted-new'}};assert.equal(resultIsCurrent(workflow,workflow.results[1]),false);
 delete workflow.results[0].observations;assert.equal(resultIsCurrent(workflow,workflow.results[1]),false);workflow.results[1].inputs.source=99;assert.equal(resultIsCurrent(workflow,workflow.results[1]),false);
});
test('ordering is distinct from freshness dependencies and undeclared outputs are rejected',()=>{
 const definitions=[{...step('first'),after:[],dependsOn:[],outputs:['artifacts']},{...step('second',[]),after:['first']}];const steps=materializeSteps(definitions);assert.deepEqual(steps[1].after,['first']);assert.deepEqual(steps[1].dependsOn,[]);
 assert.ok(workflowIssues([{...definitions[0],outputs:['artifacts']},{...definitions[1],dependsOn:['first'],inputBindings:{first:['not-declared']}}]).some(issue=>issue.field==='inputBindings'));
});
test('disabling an explicitly bound evidence producer cannot silently downgrade the input to another report',()=>{
 const definitions=[{...step('source'),enabled:false,outputs:['report','source-view']},{...step('verify',['source']),inputBindings:{source:['source-view']}}];assert.throws(()=>materializeSteps(definitions),/disabled or missing step/);
});

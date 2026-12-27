const {test}=require('node:test');const assert=require('node:assert/strict');
const {AdaptiveContextPlanner}=require('../lib/node/harness/core/context-planning');
const planner=new AdaptiveContextPlanner();const allocation={capacityTokens:10000,fixedTokens:6000,currentTokens:9300,triggerRatio:.75,targetRatio:.5,preferredRecentMessages:12};
test('history watermarks exclude fixed costs and choose an attainable target with useful headroom',()=>{
 const plan=planner.plan({...allocation,candidates:[{through:10,estimatedTokens:8500,retainedMessages:14},{through:15,estimatedTokens:7900,retainedMessages:8},{through:18,estimatedTokens:7400,retainedMessages:4}]});
 assert.equal(plan.triggerTokens,9000);assert.equal(plan.targetTokens,8000);assert.equal(plan.through,15);assert.equal(plan.reason,'headroom');
});
test('unreachable target never triggers repeated small compactions when the request fits',()=>{
 const plan=planner.plan({...allocation,candidates:[{through:10,estimatedTokens:9200,retainedMessages:12}]});assert.equal(plan.decision,'reuse');assert.equal(plan.reason,'no_useful_compaction');
 assert.equal(planner.plan({...allocation,currentTokens:8500,candidates:[]}).reason,'below_trigger');
});
test('hard overflow selects the most useful bounded batch and stops when no reduction is possible',()=>{
 const input={...allocation,currentTokens:14000};assert.equal(planner.plan({...input,candidates:[{through:5,estimatedTokens:12000,retainedMessages:15},{through:9,estimatedTokens:10001,retainedMessages:8}]}).through,9);
 assert.equal(planner.plan({...input,candidates:[{through:5,estimatedTokens:14001,retainedMessages:15}]}).decision,'overflow');
 assert.equal(planner.plan({...input,fixedTokens:10000,candidates:[]}).reason,'fixed_overflow');
});

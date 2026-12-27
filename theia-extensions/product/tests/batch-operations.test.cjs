const {test}=require('node:test'),assert=require('node:assert/strict');
const {validateBatch,executeBatch}=require('../lib/node/harness/core/batch-operations');
test('generic dependency scheduler accepts forward references, bounds concurrency and preserves input order',async()=>{
 const nodes=[{id:'last',dependsOn:['first','second']},{id:'first',dependsOn:[]},{id:'second',dependsOn:[]}];let active=0,maximum=0;const ran=[];
 const result=await executeBatch(nodes,new AbortController().signal,2,async node=>{active++;maximum=Math.max(maximum,active);ran.push(node.id);await new Promise(resolve=>setImmediate(resolve));active--;return{succeeded:true,value:node.id};});
 assert.equal(maximum,2);assert.deepEqual(ran,['first','second','last']);assert.deepEqual(result.map(item=>item.id),nodes.map(item=>item.id));
});
test('generic dependency scheduler isolates failures and drains in-flight work before returning',async()=>{
 const nodes=[{id:'a',dependsOn:[]},{id:'b',dependsOn:[]},{id:'c',dependsOn:['a']},{id:'d',dependsOn:['c']}];let finished=false;
 const results=await executeBatch(nodes,new AbortController().signal,2,async node=>{if(node.id==='a')throw Error('private details');await new Promise(resolve=>setImmediate(resolve));finished=true;return{succeeded:true,value:'done'};});
 assert.ok(finished);assert.deepEqual(results.map(item=>item.state),['failed','succeeded','skipped','skipped']);assert.ok(!JSON.stringify(results).includes('private details'));
 assert.throws(()=>validateBatch([{id:'a',dependsOn:['b']},{id:'b',dependsOn:['a']}]));
});
test('observer failure never releases an in-flight batch early',async()=>{
 let finished=0;const nodes=[{id:'a',dependsOn:[]},{id:'b',dependsOn:[]}];await assert.rejects(()=>executeBatch(nodes,new AbortController().signal,2,async()=>{await new Promise(resolve=>setImmediate(resolve));finished++;return{succeeded:true,value:'done'};},()=>{throw Error('Observer failed');}),/Observer failed/);assert.equal(finished,2);
});

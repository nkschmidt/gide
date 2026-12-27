require('reflect-metadata');
const {test}=require('node:test'),assert=require('node:assert/strict');
const {LocalModelService}=require('../lib/node/local-model-service');
const {LOCAL_MODEL_REQUIREMENTS,DEFAULT_LOCAL_MODEL}=require('../lib/common/project-service');
test('startup provisions role requirements once, retries failures, and warms only configured roles',async()=>{
 const service=new LocalModelService(),calls=[],waiting=[];let fail=true;
 service.installAndPull=async(model,warm)=>{calls.push({model,warm});await new Promise(resolve=>waiting.push(resolve));if(fail){fail=false;throw Error('Temporary failure');}};
 const tick=()=>new Promise(resolve=>setImmediate(resolve));
 service.onStart();service.ensureSetup();assert.equal(calls.length,1);waiting.shift()();await tick();assert.equal(service.job.state,'error');
 service.ensureSetup();service.ensureSetup();assert.equal(calls.length,2);
 for(let n=0;n<LOCAL_MODEL_REQUIREMENTS.length;n++){assert.equal(service.job.state,'running');waiting.shift()();await tick();}
 assert.equal(service.job.state,'done');service.ensureSetup();assert.equal(calls.length,LOCAL_MODEL_REQUIREMENTS.length+1);
 assert.deepEqual(calls.slice(1),LOCAL_MODEL_REQUIREMENTS.map(r=>({model:r.model,warm:r.warmOnStartup})));
 assert.ok(calls.some(c=>c.model===DEFAULT_LOCAL_MODEL&&c.warm));assert.deepEqual(LOCAL_MODEL_REQUIREMENTS.map(r=>r.model),[DEFAULT_LOCAL_MODEL]);
});

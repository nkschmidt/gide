const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs/promises');const os=require('node:os');const path=require('node:path');const {createHash}=require('node:crypto');
const {SpeechModels}=require('../lib/node/speech/speech-models');
const payload=Buffer.from('local model fixture');
const catalog=['tiny','base'].map(id=>({id,name:id,repository:`fixture/${id}`,revision:'0123456789',files:[{path:'onnx/model.onnx',bytes:payload.length,sha256:createHash('sha256').update(payload).digest('hex')}]}));
async function settled(service){const end=Date.now()+3000;let state;do{state=await service.status();if(['ready','error'].includes(state.state))return state;await new Promise(r=>setTimeout(r,10));}while(Date.now()<end);throw Error(JSON.stringify(state));}
test('startup downloads and verifies once; restart reuses the IDE cache and exposes only catalog assets',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'gide-speech-assets-'));let downloads=0;
 const download=async()=>{downloads++;return new Response(payload);};const first=new SpeechModels(root,catalog,download);
 try{first.onStart();const status=await settled(first);assert.equal(status.state,'ready');assert.equal(status.completed,payload.length);assert.equal(downloads,1);
 assert.ok(await first.asset('tiny','0123456789','onnx/model.onnx'));assert.equal(await first.asset('tiny','0123456789','../../settings.json'),undefined);assert.equal(await first.asset('base','0123456789','onnx/model.onnx'),undefined);
 await assert.rejects(first.save({model:'../../outside',language:'auto'}));await first.onStop();
 const second=new SpeechModels(root,catalog,download);second.onStart();assert.equal((await settled(second)).state,'ready');assert.equal(downloads,1);await second.onStop();
 }finally{await first.onStop();await fs.rm(root,{recursive:true,force:true});}
});
test('bad checksums never become usable; retry repairs the file and preferences persist',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'gide-speech-retry-'));let valid=false;
 const service=new SpeechModels(root,catalog,async()=>new Response(valid?payload:Buffer.alloc(payload.length)));
 try{service.onStart();assert.equal((await settled(service)).state,'error');assert.equal(await service.asset('tiny','0123456789','onnx/model.onnx'),undefined);
 valid=true;await service.retry();assert.equal((await settled(service)).state,'ready');await service.save({model:'base',language:'auto'});assert.equal((await settled(service)).model,'base');
 await service.onStop();const next=new SpeechModels(root,catalog,async()=>{throw Error('must use cache');});next.onStart();const state=await settled(next);assert.equal(state.state,'ready');assert.equal(state.language,'auto');assert.equal(state.model,'base');await next.onStop();
 }finally{await service.onStop();await fs.rm(root,{recursive:true,force:true});}
});
test('changing model cancels the previous download; stale setup cannot replace the selected status',{timeout:10000},async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'gide-speech-switch-'));let aborted=false;let signalStarted;const started=new Promise(resolve=>{signalStarted=resolve;});
 const service=new SpeechModels(root,catalog,async(url,options)=>{if(String(url).includes('/tiny/'))return new Promise((resolve,reject)=>{options.signal.addEventListener('abort',()=>{aborted=true;reject(new Error('aborted'));},{once:true});signalStarted();});return new Response(payload);});
 try{service.onStart();await started;await service.save({model:'base',language:'auto'});const state=await settled(service);assert.equal(state.state,'ready');assert.equal(state.model,'base');assert.equal(aborted,true);
 }finally{await service.onStop();await fs.rm(root,{recursive:true,force:true});}
});

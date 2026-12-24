const {test}=require('node:test'),assert=require('node:assert/strict');
const {LocalResourceLocks}=require('../lib/node/harness/core/resource-locks');
const gate=()=>{let release;const promise=new Promise(resolve=>{release=resolve;});return{promise,release};};
const until=async fn=>{for(let n=0;n<200;n++){if(fn())return;await new Promise(r=>setTimeout(r,5));}assert.fail('Timed out');};
test('read leases overlap while a queued writer blocks later readers fairly',async()=>{
 const locks=new LocalResourceLocks(),signal=new AbortController().signal,a=gate(),b=gate(),write=gate(),started=[];
 const run=(mode,id,g)=>locks.run([{key:'resource',mode}],signal,async()=>{started.push(id);await g.promise;});
 const first=run('read','a',a),second=run('read','b',b);await until(()=>started.length===2);const writer=run('write','write',write),later=run('read','later',{promise:Promise.resolve()});
 a.release();await first;assert.deepEqual(started,['a','b']);b.release();await second;await until(()=>started.includes('write'));assert.deepEqual(started,['a','b','write']);write.release();await Promise.all([writer,later]);assert.deepEqual(started,['a','b','write','later']);
});
test('multi-resource locks avoid deadlocks, cancel queued work and release after failure',async()=>{
 const locks=new LocalResourceLocks(),signal=new AbortController().signal,hold=gate(),entered=gate();
 const first=locks.run([{key:'z',mode:'write'},{key:'a',mode:'write'}],signal,async()=>{entered.release();await hold.promise;});await entered.promise;
 const controller=new AbortController();let ran=false;const cancelled=locks.run([{key:'a',mode:'read'}],controller.signal,async()=>{ran=true;});controller.abort(new Error('Stopped'));await assert.rejects(cancelled,/Stopped/);assert.equal(ran,false);
 const second=locks.run([{key:'a',mode:'write'},{key:'z',mode:'write'}],signal,async()=>{throw new Error('Failure');});hold.release();await first;await assert.rejects(second,/Failure/);let completed=false;await locks.run([{key:'a',mode:'write'},{key:'z',mode:'write'}],signal,async()=>{completed=true;});assert.ok(completed);
});

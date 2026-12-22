const {test}=require('node:test');const assert=require('node:assert/strict');
const {DictationSession}=require('../lib/browser/speech/dictation-session');
const status={state:'ready',model:'tiny',language:'auto',revision:'fixed'};
const tick=()=>new Promise(r=>setImmediate(r));
class Capture{async start(consume){this.consume=consume;this.running=true;}async stop(){this.running=false;}emit(value,count=1){for(let i=0;i<count&&this.running;i++)this.consume(new Float32Array(1600).fill(value));}}
test('live partials replace their own span, preserve the draft, and final recognition is awaited before editing',async()=>{
 const capture=new Capture();let calls=0;const outputs=[];
 const engine={load:async()=>{},transcribe:async()=>++calls===1?'recognized':'recognized final words',dispose(){}};
 const session=new DictationSession(capture,engine,text=>outputs.push(text),()=>{});
 await session.start(status,'Existing draft.');capture.emit(0.02,7);await tick();assert.equal(outputs.at(-1),'Existing draft. recognized');assert.equal(session.active,true);
 await session.stop();assert.equal(outputs.at(-1),'Existing draft. recognized final words');assert.equal(session.active,false);assert.equal(capture.running,false);session.dispose();
});
test('silence produces no transcription; cancellation ignores in-flight results and frees capture',async()=>{
 const capture=new Capture();let resolve;let calls=0;let disposed=0;const outputs=[];
 const engine={load:async()=>{},transcribe:()=>{calls++;return new Promise(r=>resolve=r);},dispose(){disposed++;}};
 const session=new DictationSession(capture,engine,text=>outputs.push(text),()=>{});
 await session.start(status,'Keep this');capture.emit(0,40);assert.equal(calls,0);capture.emit(0.02,7);assert.equal(calls,1);
 session.cancel();resolve('stale result');await tick();assert.deepEqual(outputs,[]);assert.equal(capture.running,false);assert.equal(session.active,false);assert.equal(disposed,1);
});
test('speech setup or microphone failure leaves the existing text untouched',async()=>{
 const outputs=[];const capture={start:async()=>{throw Error('permission denied');},stop:async()=>{}};
 const session=new DictationSession(capture,{load:async()=>{},transcribe:async()=>'',dispose(){}},text=>outputs.push(text),()=>{});
 await session.start(status,'Original');assert.equal(session.state,'error');assert.match(session.error,/permission denied/);assert.deepEqual(outputs,[]);
});

test('decoder streams words before the inference finishes and rejects stale partials',async()=>{
 const capture=new Capture();const outputs=[];let finish;let partial;
 const engine={load:async()=>{},transcribe:(_audio,_language,callback)=>{partial=callback;return new Promise(r=>finish=r);},dispose(){}};
 const session=new DictationSession(capture,engine,text=>outputs.push(text),()=>{});
 await session.start(status,'Draft');capture.emit(0.02,7);
 partial('Проверь');assert.equal(outputs.at(-1),'Draft Проверь');
 partial('Проверь проект');assert.equal(outputs.at(-1),'Draft Проверь проект');
 session.cancel();partial('stale');finish('stale');await tick();assert.equal(outputs.at(-1),'Draft Проверь проект');
});

const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs/promises');const os=require('node:os');const path=require('node:path');
const {ParakeetEngine}=require('../lib/node/speech/native-engine');const {SpeechRecognition}=require('../lib/node/speech/recognition-service');
test('native process preserves split UTF-8 results, supports CPU fallback and cancels in-flight recognition',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'gide-native-speech-'));const script=path.join(dir,'engine.cjs');
 await fs.writeFile(script,`if(!process.argv.includes('--cpu'))process.exit(1);process.stdout.write('{"ready":true}\\n');let data=Buffer.alloc(0);process.stdin.on('data',chunk=>{data=Buffer.concat([data,chunk]);if(data.length<4||data.length<4+data.readUInt32LE(0)*4)return;const value=data.readFloatLE(4);data=Buffer.alloc(0);if(value===0.5)return;const out=Buffer.from(JSON.stringify({text:'Проверь проект',words:[]})+'\\n');const cut=out.indexOf(Buffer.from('П'))+1;process.stdout.write(out.subarray(0,cut));setImmediate(()=>process.stdout.write(out.subarray(cut)));});`);
 const engine=new ParakeetEngine(()=>process.execPath);try{
 await engine.prepare(script);const pcm=Buffer.alloc(4);const result=await engine.transcribe(pcm,new AbortController().signal);assert.equal(result.text,'Проверь проект');
 pcm.writeFloatLE(0.5);const controller=new AbortController();const pending=engine.transcribe(pcm,controller.signal);await new Promise(r=>setImmediate(r));controller.abort();await assert.rejects(pending,/stopped/);
 await engine.prepare(script);pcm.writeFloatLE(0);assert.equal((await engine.transcribe(pcm,new AbortController().signal)).text,'Проверь проект');
 }finally{engine.dispose();await fs.rm(dir,{recursive:true,force:true});}
});
test('recognition boundary rejects malformed, oversized or non-finite audio and cancels the exact request',async()=>{
 let finish;let observed;const engine={prepare:async()=>{},transcribe:(audio,signal)=>{observed=audio;return new Promise((resolve,reject)=>{finish=resolve;signal.addEventListener('abort',()=>reject(Error('aborted')),{once:true});});},dispose(){}};
 const service=new SpeechRecognition({modelPath:async()=>'/verified-model'},engine);
 await assert.rejects(service.recognize('../invalid','AAAAAA=='),/Invalid speech request/);
 await assert.rejects(service.recognize('bad','not base64'),/Invalid speech audio/);
 const invalid=Buffer.alloc(4);invalid.writeFloatLE(NaN);await assert.rejects(service.recognize('nan',invalid.toString('base64')),/sample/);
 const pcm=Buffer.alloc(16);const pending=service.recognize('request-1',pcm.toString('base64'));await new Promise(r=>setImmediate(r));assert.equal(observed.length,16);
 const queued=service.recognize('request-2',pcm.toString('base64')); const cancelled=assert.rejects(queued);await service.cancelRecognition('request-2');await cancelled;assert.equal(observed.length,16);
 await service.cancelRecognition('request-1');await assert.rejects(pending,/aborted/);service.onStop();
});
test('failed native initialization can be retried instead of retaining a rejected preparation',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'gide-speech-retry-'));const script=path.join(dir,'engine.cjs');const counter=path.join(dir,'attempts');
 await fs.writeFile(script,`const fs=require('fs');const file=${JSON.stringify(counter)};let count=0;try{count=Number(fs.readFileSync(file,'utf8'));}catch{}fs.writeFileSync(file,String(++count));if(count<=2)process.exit(1);process.stdout.write('{"ready":true}\\n');process.stdin.resume();`);
 const engine=new ParakeetEngine(()=>process.execPath);try{await assert.rejects(engine.prepare(script),/stopped/);await engine.prepare(script);assert.equal(Number(await fs.readFile(counter,'utf8')),3);}finally{engine.dispose();await fs.rm(dir,{recursive:true,force:true});}
});

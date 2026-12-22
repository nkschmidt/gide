const {test}=require('node:test');const assert=require('node:assert/strict');
const {Tensor}=require('onnxruntime-web');
const {SpeechGate}=require('../lib/browser/speech/speech-gate');
function detector(probability){const gate=new SpeechGate();const frames=[];gate.session={run:async inputs=>{
 frames.push([...inputs.input.data]);assert.deepEqual(inputs.input.dims,[1,576]);assert.deepEqual(inputs.state.dims,[2,1,128]);assert.equal(Number(inputs.sr.data[0]),16000);
 return {output:new Tensor('float32',[probability],[1,1]),stateN:new Tensor('float32',new Float32Array(256),[2,1,128])};
}};return{gate,frames};}
test('speech detection requires sustained speech and preserves Silero context across frames',async()=>{
 const {gate,frames}=detector(0.9);const audio=Float32Array.from({length:3000},(_,i)=>i/3000);
 assert.equal(await gate.containsSpeech(audio),true);assert.equal(frames.length,5);
 assert.deepEqual(frames[0].slice(0,64),Array(64).fill(0));assert.deepEqual(frames[1].slice(0,64),[...audio.slice(448,512)]);
 assert.equal(await gate.containsSpeech(new Float32Array(512)),false);
});
test('non-speech never reaches transcription, even when the audio is loud',async()=>{
 const {gate}=detector(0.05);assert.equal(await gate.containsSpeech(new Float32Array(32000).fill(0.5)),false);
 await assert.rejects(new SpeechGate().containsSpeech(new Float32Array(100)),/not ready/);
});

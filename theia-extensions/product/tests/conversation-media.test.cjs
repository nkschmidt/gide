const {test}=require('node:test');const assert=require('node:assert/strict');
const {LocalConversationVoice,OggVoiceDecoder}=require('../lib/node/conversations/media');
function oggPage(serial,sequence,flags,granule,packet){const laces=[];for(let left=packet.length;left>=255;left-=255)laces.push(255);laces.push(packet.length%255);const page=Buffer.alloc(27+laces.length+packet.length);page.write('OggS');page[5]=flags;page.writeBigUInt64LE(BigInt(granule),6);page.writeUInt32LE(serial,14);page.writeUInt32LE(sequence,18);page[26]=laces.length;Buffer.from(laces).copy(page,27);packet.copy(page,27+laces.length);let crc=0;for(const byte of page){crc^=byte<<24;for(let bit=0;bit<8;bit++)crc=((crc<<1)^((crc&0x80000000)?0x04c11db7:0))>>>0;}page.writeUInt32LE(crc,22);return page;}
function silence(){const head=Buffer.alloc(19);head.write('OpusHead');head[8]=1;head[9]=1;head.writeUInt32LE(48000,12);const tags=Buffer.alloc(16);tags.write('OpusTags');return Buffer.concat([oggPage(1,0,2,0,head),oggPage(1,1,0,0,tags),...Array.from({length:50},(_,i)=>oggPage(1,i+2,i===49?4:0,(i+1)*960,Buffer.from([0xf8,0xff,0xfe])))]);}
test('packaged Ogg/Opus decoder produces finite local 16 kHz PCM without external processes',async()=>{
 const pcm=await new OggVoiceDecoder().decode(silence(),'audio/ogg',new AbortController().signal);assert.equal(pcm.length,16000);assert.ok(pcm.every(Number.isFinite));
});
test('voice decoder rejects malformed streams, foreign formats, excessive duration and chained sources',async()=>{
 const decoder=new OggVoiceDecoder(),signal=new AbortController().signal;await assert.rejects(decoder.decode(Buffer.from('garbage'),'audio/ogg',signal),/Invalid Ogg/);await assert.rejects(decoder.decode(silence(),'audio/mp3',signal),/Ogg\/Opus/);await assert.rejects(decoder.decode(new Uint8Array(4*1024*1024+1),'audio/ogg',signal),/two minutes/);
 const head=silence().subarray(0,47);head.writeBigUInt64LE(BigInt(48000*121),6);await assert.rejects(decoder.decode(head,'audio/ogg',signal),/two minutes/);
 const chained=silence();chained.writeUInt32LE(2,47+14);await assert.rejects(decoder.decode(chained,'audio/ogg',signal),/Chained/);
 const aborted=new AbortController();aborted.abort();await assert.rejects(decoder.decode(silence(),'audio/ogg',aborted.signal));
});
test('local voice chunks overlap without repeating a trailing window or translated text',async()=>{
 const calls=[],speech={recognize:async(id,pcm)=>{calls.push(Buffer.from(pcm,'base64').length);return{text:calls.length===1?'Проверь этот проект':'этот проект и тесты'};},cancelRecognition:async()=>{}};
 const voice=new LocalConversationVoice(speech,{decode:async()=>new Float32Array(16000*39)});assert.equal(await voice.transcribe(new Uint8Array(),'audio/ogg',new AbortController().signal),'Проверь этот проект и тесты');assert.deepEqual(calls,[16000*20*4,16000*20*4]);
});
test('voice cancellation targets the active recognition and never dispatches a partial transcript',async()=>{
 const controller=new AbortController();let cancelled;
 const voice=new LocalConversationVoice({recognize:async id=>{controller.abort();return{text:'partial'};},cancelRecognition:async id=>{cancelled=id;}},{decode:async()=>new Float32Array(16000)});
 await assert.rejects(voice.transcribe(new Uint8Array(),'audio/ogg',controller.signal));assert.ok(cancelled);
 const empty=new LocalConversationVoice({recognize:async()=>({text:''}),cancelRecognition:async()=>{}},{decode:async()=>new Float32Array(1)});await assert.rejects(empty.transcribe(new Uint8Array(),'audio/ogg',new AbortController().signal),/No speech/);
});
test('bundled backend initializes WASM and decodes voice without shipping separate codec assets',async()=>{
 const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),esbuild=require('esbuild');const dir=await fs.mkdtemp(path.join(os.tmpdir(),'gide-media-bundle-'));try{const bundle=path.join(dir,'media.cjs');await esbuild.build({entryPoints:[require.resolve('../lib/node/conversations/media')],bundle:true,platform:'node',format:'cjs',outfile:bundle,logLevel:'silent'});const {OggVoiceDecoder:BundledDecoder}=require(bundle);const pcm=await new BundledDecoder().decode(silence(),'audio/ogg',new AbortController().signal);assert.equal(pcm.length,16000);}finally{await fs.rm(dir,{recursive:true,force:true});}
});

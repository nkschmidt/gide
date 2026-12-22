import { env } from 'onnxruntime-web';
import { SpeechGate } from './speech-gate';
env.wasm.wasmPaths = new URL('./wasm/', self.location.href).href;
env.wasm.numThreads = 1;
const gate = new SpeechGate();let sequence = Promise.resolve();
self.onmessage = event => {
    const request = event.data;
    sequence = sequence.catch(() => undefined).then(async () => {
        try { await gate.load(); const result = request.type === 'detect' ? await gate.containsSpeech(request.audio) : true;self.postMessage({id:request.id,result}); }
        catch(error){self.postMessage({id:request.id,error:error instanceof Error?error.message:'Local speech detection failed.'});}
    });
};

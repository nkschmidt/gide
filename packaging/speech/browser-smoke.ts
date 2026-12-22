// Development-only browser fixture. Exercises real capture/resampling, NativeSpeech and the dictation state machine without a microphone.
import { DictationSession } from '../../theia-extensions/product/src/browser/speech/dictation-session';
import { BrowserAudioCapture } from '../../theia-extensions/product/src/browser/speech/browser-audio';
import { NativeSpeechRecognizer } from '../../theia-extensions/product/src/browser/speech/recognizer';
async function request(action: string, payload = {}): Promise<any> { const response=await fetch('/'+action,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload)});const result=await response.json();if(!response.ok)throw new Error(result.error);return result; }
const draft = document.querySelector<HTMLTextAreaElement>('#draft')!;
const status = document.querySelector<HTMLElement>('#status')!;
const events = document.querySelector<HTMLElement>('#events')!;
let sourceName = 'en'; let context: AudioContext | undefined; let start = 0;
const capture = new BrowserAudioCapture(async () => {
    const audio = context = new AudioContext({ sampleRate: 48000 }); await audio.resume();
    let buffer: AudioBuffer;
    if (sourceName === 'noise' || sourceName === 'silence') {
        buffer = audio.createBuffer(1, 48000 * 4, 48000);
        if (sourceName === 'noise') {
            const samples = buffer.getChannelData(0);
            for (let i=0;i<samples.length;i++) samples[i] = 0.1 * Math.sin(2*Math.PI*440*i/48000) + (i % 12000 < 100 ? 0.2 * Math.sin(i*1.7) : 0);
        }
    } else {
        const data = await (await fetch(`/audio-${sourceName}.wav`)).arrayBuffer();
        buffer = await audio.decodeAudioData(data);
    }
    const source = audio.createBufferSource(); source.buffer = buffer;
    const destination = audio.createMediaStreamDestination(); source.connect(destination); source.start();
    return destination.stream;
});
const originalStop = capture.stop.bind(capture);
capture.stop = async () => { await originalStop(); if (context && context.state !== 'closed') await context.close(); context = undefined; };
const session = new DictationSession(capture, new NativeSpeechRecognizer(() => ({
    prepareRecognition: () => request('prepare'),
    recognize: (id: string, pcm: string) => request('recognize', { id, pcm }),
    cancelRecognition: (id: string) => request('cancel', { id })
} as import('../../theia-extensions/product/src/common/speech-service').SpeechService)), text => {
    draft.value = text; document.querySelector('#live')!.textContent = session.stableText + (session.stableText && session.tentativeText ? ' ' : '') + session.tentativeText; events.textContent += `${((performance.now() - start) / 1000).toFixed(1)}s: ${text}\n`;
}, () => { status.textContent = session.state + (session.error ? `: ${session.error}` : ''); draft.readOnly = session.active; });
for (const kind of ['noise','silence']) { const button=document.createElement('button'); button.id=kind; button.textContent=`Start ${kind} sample`; document.body.prepend(button); }
for (const language of ['en','ru','noise','silence']) document.querySelector(`#${language}`)!.addEventListener('click', async () => {
    if (session.active) { await session.stop(); return; }
    const setup = await (await fetch('/status')).json();
    if (!setup.ready) { status.textContent = 'Model download is not finished'; return; }
    sourceName = language; draft.value = 'Existing draft.'; events.textContent = ''; start = performance.now();
    await session.start({ model:'parakeet-v3-q8', language:'auto', state:'ready', revision:setup.revision, phase:'',completed:0,total:0,models:[] }, draft.value);
});
document.querySelector('#stop')!.addEventListener('click', () => void session.stop());
window.addEventListener('pagehide', () => session.dispose());

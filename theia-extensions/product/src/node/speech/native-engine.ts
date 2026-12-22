import { StringDecoder } from 'string_decoder';
import { spawn, ChildProcessWithoutNullStreams } from 'child_process';
import { existsSync } from 'fs';
import { join, resolve, dirname } from 'path';
import { SpeechResult } from '../../common/speech-service';
export interface SpeechRecognitionEngine { prepare(model: string): Promise<void>; transcribe(audio: Buffer, signal: AbortSignal): Promise<SpeechResult>; dispose(): void; }
export function speechExecutable(): string {
    const name = process.platform === 'win32' ? 'gide-speech.exe' : 'gide-speech';
    const candidates = [process.env.GIDE_RESOURCES_DIR && join(process.env.GIDE_RESOURCES_DIR, 'runtime/speech', name), join(__dirname, 'speech-runtime', name)];
    let folder = __dirname;
    for (let i=0;i<8;i++) { candidates.push(join(folder, `packaging/speech/runtime/${process.platform}-${process.arch}`, name)); folder=dirname(folder); }
    const executable = candidates.find(file => file && existsSync(file));
    if (!executable) throw new Error('The Parakeet runtime is missing. Build or reinstall the IDE speech runtime, then retry.');
    return resolve(executable);
}
/** Persistent native process; no shell, user script, audio files or external inference service. */
export class ParakeetEngine implements SpeechRecognitionEngine {
    private child?: ChildProcessWithoutNullStreams; private ready?: Promise<void>; private model = ''; private cpu = false; private generation = 0;
    private pending?: { resolve(value: SpeechResult): void; reject(error: Error): void };
    constructor(private readonly executable: () => string = speechExecutable) { }
    prepare(model: string): Promise<void> {
        if (this.ready && this.model === model) return this.ready;
        this.dispose(); this.model = model; const generation = this.generation;
        const start = () => new Promise<void>((resolveReady, rejectReady) => {
            let buffer = ''; let settled = false; const decoder = new StringDecoder('utf8');
            const child = this.child = spawn(this.executable(), [model, ...(this.cpu ? ['--cpu'] : [])], { stdio: 'pipe', windowsHide: true });
            const timeout = setTimeout(() => { rejectReady(new Error('Parakeet initialization timed out. Retry dictation.')); this.dispose(); }, 120000);
            child.stderr.on('data', () => { /* Native diagnostic output stays local and is not mixed with transcripts. */ });
            child.stdout.on('data', chunk => {
                buffer += decoder.write(chunk);
                if (buffer.length > 256000) { this.dispose(); return; }
                let newline: number;
                while ((newline = buffer.indexOf('\n')) >= 0) {
                    const line = buffer.slice(0,newline); buffer=buffer.slice(newline+1);
                    try {
                        const value = JSON.parse(line);
                        if (value.ready) { settled=true;clearTimeout(timeout);resolveReady(); }
                        else if (value.error) {
                            const error = new Error(String(value.error));
                            if (!settled) { clearTimeout(timeout); rejectReady(error); }
                            this.pending?.reject(error); this.pending=undefined;
                        } else if (typeof value.text === 'string' && Array.isArray(value.words)) { this.pending?.resolve(value); this.pending=undefined; }
                    } catch { this.pending?.reject(new Error('Invalid response from the local speech engine.')); this.pending=undefined; }
                }
            });
            const failed = () => { clearTimeout(timeout); const error=new Error('The local Parakeet process stopped. Retry dictation.'); if(!settled)rejectReady(error);if(this.child===child){this.pending?.reject(error);this.pending=undefined;this.child=undefined;if(settled)this.ready=undefined;} };
            child.once('error', failed);child.once('exit',failed);
            child.stdin.on('error', failed);
        });
        this.ready = start().catch(error => { if(this.cpu || generation !== this.generation)throw error;this.cpu=true;return start(); }).catch(error => { if(generation === this.generation) { this.ready=undefined;const child=this.child;this.child=undefined;child?.kill(); } throw error; });
        return this.ready;
    }
    async transcribe(audio: Buffer, signal: AbortSignal): Promise<SpeechResult> {
        await this.ready; signal.throwIfAborted();
        if (!this.child) throw new Error('Parakeet is not ready.');
        if (this.pending) throw new Error('The local speech engine is busy.');
        const child=this.child;
        const abort=() => this.dispose();signal.addEventListener('abort',abort,{once:true});
        const timeout=setTimeout(abort,60000);
        try { return await new Promise<SpeechResult>((resolveResult,reject)=>{
            this.pending={resolve:resolveResult,reject};const header=Buffer.alloc(4);header.writeUInt32LE(audio.length/4);
            child.stdin.write(Buffer.concat([header,audio]));
        }); } finally { clearTimeout(timeout);signal.removeEventListener('abort',abort); }
    }
    dispose(): void { ++this.generation; const child=this.child;this.child=undefined;this.ready=undefined;this.pending?.reject(new Error('Local recognition stopped.'));this.pending=undefined;child?.kill(); }
}

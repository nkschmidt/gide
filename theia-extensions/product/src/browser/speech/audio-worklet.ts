export {};
declare const sampleRate: number;
declare abstract class AudioWorkletProcessor { readonly port: MessagePort; abstract process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean; }
declare function registerProcessor(name: string, processor: typeof AudioWorkletProcessor): void;
class DictationAudio extends AudioWorkletProcessor {
    private buffer = new Float32Array(1600); private size = 0;
    private sum = 0; private count = 0; private position = 0;
    constructor() {
        super(); this.port.onmessage = event => { if (event.data === 'flush') { this.flush(); this.port.postMessage({ flushed: true }); } };
    }
    private flush(): void {
        if (!this.size) return;
        const audio = this.buffer.slice(0, this.size); this.size = 0;
        this.port.postMessage({ audio }, [audio.buffer]);
    }
    process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
        outputs[0]?.[0]?.fill(0); // Keep the processing graph alive without microphone feedback.
        const input = inputs[0]?.[0]; if (!input) return true;
        const ratio = 16000 / sampleRate;
        for (const sample of input) {
            this.sum += sample; this.count++; this.position += ratio;
            if (this.position >= 1) {
                this.buffer[this.size++] = this.sum / this.count;
                this.position -= 1; this.sum = 0; this.count = 0;
                if (this.size === this.buffer.length) this.flush();
            }
        }
        return true;
    }
}
registerProcessor('gide-dictation-audio', DictationAudio);

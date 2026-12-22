import { InferenceSession, Tensor } from 'onnxruntime-web';
/** Local Silero V5 speech detection. A loud sound alone is not evidence of speech. */
export class SpeechGate {
    private session?: InferenceSession;
    async load(): Promise<void> {
        this.session ??= await InferenceSession.create(new URL('./silero-v5.onnx', self.location.href).href, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
    }
    async containsSpeech(audio: Float32Array): Promise<boolean> {
        if (!this.session) throw new Error('The local speech detector is not ready.');
        let state: Tensor = new Tensor('float32', new Float32Array(256), [2, 1, 128]);
        const sampleRate = new Tensor('int64', [BigInt(16000)], []);
        let consecutive = 0;
        try {
            for (let offset = 0; offset < audio.length; offset += 512) {
                // Silero requires 64 preceding samples in addition to each 512-sample frame.
                const samples = new Float32Array(576);
                const from = Math.max(0, offset - 64);
                samples.set(audio.subarray(from, Math.min(offset + 512, audio.length)), offset < 64 ? 64 - offset : 0);
                const input = new Tensor('float32', samples, [1, 576]);
                let output: InferenceSession.OnnxValueMapType | undefined;
                try {
                    output = await this.session.run({ input, state, sr: sampleRate });
                    consecutive = Number(output.output.data[0]) >= 0.5 ? consecutive + 1 : 0;
                    state.dispose(); state = output.stateN;
                    if (consecutive >= 5) return true;
                } finally { input.dispose(); output?.output.dispose(); }
            }
            return false;
        } finally { state.dispose(); sampleRate.dispose(); }
    }
}

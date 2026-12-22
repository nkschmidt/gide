export interface AudioCapture { start(consume: (audio: Float32Array) => void): Promise<void>; stop(): Promise<void>; }
export class BrowserAudioCapture implements AudioCapture {
    constructor(private readonly acquire: () => Promise<MediaStream> = () => navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false })) { }
    private context?: AudioContext; private stream?: MediaStream; private node?: AudioWorkletNode;
    private source?: MediaStreamAudioSourceNode; private generation = 0; private flushed?: () => void;
    async start(consume: (audio: Float32Array) => void): Promise<void> {
        if (!globalThis.isSecureContext || !navigator.mediaDevices?.getUserMedia) throw new Error('Microphone access requires localhost or HTTPS.');
        const generation = ++this.generation;
        const context = this.context = new AudioContext();
        try {
            await context.resume();
            const stream = await this.acquire();
            if (generation !== this.generation) { stream.getTracks().forEach(track => track.stop()); return; }
            this.stream = stream;
            await context.audioWorklet.addModule(new URL('speech/audio-worklet.js', document.baseURI).href);
            if (generation !== this.generation) return;
            const node = this.node = new AudioWorkletNode(context, 'gide-dictation-audio', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
            node.port.onmessage = event => { if (event.data.audio) consume(event.data.audio); if (event.data.flushed) this.flushed?.(); };
            this.source = context.createMediaStreamSource(stream); this.source.connect(node); node.connect(context.destination);
        } catch (error) {
            await this.stop(); const name = (error as DOMException)?.name;
            throw new Error(name === 'NotAllowedError' ? 'Microphone access was denied. Allow it in your browser or system settings, then try again.' : name === 'NotFoundError' ? 'No microphone was found.' : name === 'NotReadableError' ? 'The microphone is busy or unavailable.' : error instanceof Error ? error.message : 'Could not start the microphone.');
        }
    }
    async stop(): Promise<void> {
        ++this.generation;
        if (this.node && this.context?.state === 'running') {
            await new Promise<void>(resolve => { const timer = setTimeout(resolve, 300); this.flushed = () => { clearTimeout(timer); resolve(); }; this.node!.port.postMessage('flush'); });
        }
        this.source?.disconnect(); this.node?.disconnect(); this.node?.port.close();
        this.stream?.getTracks().forEach(track => track.stop());
        const context = this.context; this.context = undefined; this.stream = undefined; this.node = undefined; this.source = undefined; this.flushed = undefined;
        if (context && context.state !== 'closed') await context.close();
    }
}

import { LiveTranscript } from './live-transcript';
import type { SpeechStatus } from '../../common/speech-service';
import type { AudioCapture } from './browser-audio';
import type { SpeechRecognizer } from './recognizer';
export type DictationState = 'idle' | 'preparing' | 'recording' | 'finishing' | 'error';
interface DecodeJob { segment: number; audio: Float32Array; final: boolean; overlap: boolean; }
const rate = 16000;
function flatten(chunks: Float32Array[]): Float32Array {
    const audio = new Float32Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
    let position = 0; for (const chunk of chunks) { audio.set(chunk, position); position += chunk.length; } return audio;
}
function joinTranscript(previous: string, next: string, overlap: boolean): string {
    if (!previous) return next; if (!next) return previous;
    if (overlap) {
        const left = previous.split(/\s+/), right = next.split(/\s+/);
        const normal = (word: string) => word.toLocaleLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
        for (let count = Math.min(6, left.length, right.length); count > 0; count--) {
            if (left.slice(-count).every((word, index) => normal(word) && normal(word) === normal(right[index]))) return `${previous} ${right.slice(count).join(' ')}`.trim();
        }
    }
    return `${previous} ${next}`;
}
/** Human-input state machine. Bounded PCM windows, serialized ASR, no automatic sending. */
export class DictationSession {
    state: DictationState = 'idle'; error = ''; hint = ''; stableText = ''; tentativeText = '';
    private generation = 0; private status?: SpeechStatus; private prefix = '';
    private chunks: Float32Array[] = []; private preRoll: Float32Array[] = [];
    private samples = 0; private silence = 0; private speech = false; private decodedAt = 0; private total = 0;
    private segment = 0; private overlap = false; private loaded = false; private working = false;
    private finals: DecodeJob[] = []; private preview?: DecodeJob;
    private readonly text = new Map<number, { transcript: LiveTranscript; overlap: boolean }>();
    private finish?: () => void;
    constructor(private readonly capture: AudioCapture, private readonly recognizer: SpeechRecognizer,
        private readonly onText: (text: string) => void, private readonly changed: () => void) { }
    get active(): boolean { return ['preparing', 'recording', 'finishing'].includes(this.state); }
    async start(status: SpeechStatus, draft: string): Promise<void> {
        if (this.active) return;
        if (status.state !== 'ready') { this.fail('Parakeet is not ready. Open Settings → Voice to check setup.'); return; }
        const generation = ++this.generation;
        this.reset(); this.status = status; this.prefix = draft; this.stableText = draft; this.state = 'preparing'; this.changed();
        try {
            await Promise.all([this.capture.start(audio => { if (generation === this.generation) this.receive(audio); }), this.recognizer.load(status)]);
            if (generation !== this.generation) return;
            this.loaded = true; if (this.state === 'preparing') this.state = 'recording'; this.changed(); void this.pump(generation);
        } catch (error) { if (generation === this.generation) this.fail(error instanceof Error ? error.message : 'Could not start dictation.'); }
    }
    private reset(): void {
        this.chunks = []; this.preRoll = []; this.samples = 0; this.silence = 0; this.speech = false; this.decodedAt = 0; this.total = 0;
        this.segment = 0; this.overlap = false; this.loaded = false; this.working = false; this.finals = []; this.preview = undefined; this.text.clear(); this.error = ''; this.hint = ''; this.stableText = ''; this.tentativeText = '';
    }
    private receive(audio: Float32Array): void {
        if (!this.active) return;
        this.total += audio.length;
        let energy = 0; for (const sample of audio) energy += sample * sample;
        const voiced = Math.sqrt(energy / Math.max(1, audio.length)) > 0.006;
        if (!this.speech) {
            if (!voiced) { this.preRoll.push(audio); if (this.preRoll.length > 3) this.preRoll.shift(); return; }
            this.speech = true; this.chunks = this.preRoll; this.samples = this.chunks.reduce((sum, item) => sum + item.length, 0); this.preRoll = [];
        }
        this.chunks.push(audio); this.samples += audio.length;
        this.silence = voiced ? 0 : this.silence + audio.length;
        if (this.silence >= rate * 1.0 || this.samples >= rate * 20) {
            const forced = this.silence < rate * 1.0;
            this.queue(true); const carry = forced ? this.chunks.slice(-2) : [];
            this.segment++; this.overlap = forced; this.chunks = []; this.samples = 0; this.silence = 0; this.decodedAt = 0; this.speech = false; this.preRoll = carry;
        } else if (this.samples >= rate * 0.7 && this.samples - this.decodedAt >= rate * 0.2) { this.decodedAt = this.samples; this.queue(false); }
        if ((this.total >= rate * 180 || this.finals.length >= 3) && this.state === 'recording') {
            this.hint = this.finals.length >= 3 ? 'Dictation stopped because recognition could not keep up. Try a smaller Parakeet model.' : 'Dictation stopped after three minutes. You can start another recording.';
            void this.stop();
        }
    }
    private queue(final: boolean): void {
        if (!this.speech || this.samples < rate * 0.3) return;
        const job = { segment: this.segment, audio: flatten(this.chunks), final, overlap: this.overlap };
        if (final) { this.finals.push(job); if (this.preview?.segment === job.segment) this.preview = undefined; }
        else this.preview = job;
        void this.pump(this.generation);
    }
    private async pump(generation: number): Promise<void> {
        if (this.working || !this.loaded || generation !== this.generation) return;
        this.working = true;
        try {
            while (generation === this.generation) {
                const job = this.finals.shift() || this.preview; if (!job) break;
                if (job === this.preview) this.preview = undefined;
                let part = this.text.get(job.segment);
                if (!part) { part = { transcript: new LiveTranscript(), overlap: job.overlap }; this.text.set(job.segment, part); }
                const publish = (): void => {
                    if (generation !== this.generation) return;
                    let stable = ''; let tentative = '';
                    for (const [, item] of [...this.text].sort(([a], [b]) => a - b)) {
                        stable = joinTranscript(stable + (tentative ? ` ${tentative}` : ''), item.transcript.stable, item.overlap);
                        tentative = item.transcript.tentative;
                    }
                    this.stableText = this.prefix + (this.prefix && (stable || tentative) && !/\s$/.test(this.prefix) ? ' ' : '') + stable;
                    this.tentativeText = tentative;
                    const draft = this.stableText + (stable && tentative ? ' ' : '') + tentative;
                    this.onText(draft.slice(0, 32000)); this.changed();
                    if (draft.length >= 32000 && this.state === 'recording') { this.hint = 'The message reached its length limit. Dictation stopped.'; void this.stop(); }
                };
                const value = await this.recognizer.transcribe(job.audio, this.status!.language, text => {
                    if (generation !== this.generation) return;
                    part!.transcript.stream(text); publish();
                });
                if (generation !== this.generation) return;
                part.transcript.accept(typeof value === 'string' ? value : value.text, job.final, typeof value === 'string' ? [] : value.words, job.audio.length / 16); publish();
            }
        } catch (error) { if (generation === this.generation) this.fail(error instanceof Error ? error.message : 'Local recognition failed.'); }
        finally { if (generation === this.generation) { this.working = false; this.settle(); } }
    }
    async stop(): Promise<void> {
        if (this.state === 'preparing') { this.cancel(); return; }
        if (this.state !== 'recording') return;
        const generation = this.generation; this.state = 'finishing'; this.changed();
        await this.capture.stop(); if (generation !== this.generation) return;
        this.queue(true); this.speech = false;
        await new Promise<void>(resolve => { this.finish = resolve; this.settle(); });
    }
    private settle(): void {
        if (this.state === 'finishing' && !this.working && !this.finals.length && !this.preview) { this.state = 'idle'; this.finish?.(); this.finish = undefined; this.changed(); }
    }
    private fail(message: string): void { this.cancel(); this.state = 'error'; this.error = message; this.changed(); }
    cancel(): void {
        ++this.generation; void this.capture.stop().catch(() => undefined); this.recognizer.dispose(); this.finish?.(); this.finish = undefined;
        this.reset(); this.state = 'idle'; this.changed();
    }
    dispose(): void { this.cancel(); }
}

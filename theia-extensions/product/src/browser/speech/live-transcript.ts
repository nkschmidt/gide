import type { SpeechWord } from '../../common/speech-service';
const words = (value: string): string[] => value.trim().split(/\s+/u).filter(Boolean);
const normal = (word: string): string => word.toLocaleLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
/** Local agreement: confirmed words remain stable; the latest hypothesis replaces its tentative tail. */
export class LiveTranscript {
    private confirmed: string[] = [];
    private previous: string[] = [];
    private hypothesis: string[] = [];
    private streaming: string[] = [];
    private complete = false;
    get stable(): string { return this.confirmed.join(' '); }
    get tentative(): string { return this.hypothesis.slice(this.confirmed.length).join(' '); }
    private compose(candidate: string[]): void {
        this.hypothesis = [...this.confirmed, ...candidate.slice(this.confirmed.length)];
    }
    stream(text: string): void {
        if (this.complete) return;
        this.streaming = words(text);
        // A new decoder pass replays its prefix. Keep the unvisited old suffix visible,
        // but replace visited words immediately, even when the new spelling is shorter.
        this.compose([...this.streaming, ...this.previous.slice(this.streaming.length)]);
    }
    accept(text: string, final: boolean, metadata: SpeechWord[] = [], duration = 0): void {
        const candidate = words(text);
        if (!candidate.length) {
            if (final) { this.confirmed = []; this.previous = []; this.hypothesis = []; this.complete = true; }
            return;
        }
        if (final) {
            this.compose(candidate); this.confirmed = [...this.hypothesis]; this.complete = true;
        } else {
            let agreement = 0;
            while (agreement < Math.min(this.previous.length, candidate.length - 1) && normal(this.previous[agreement]) === normal(candidate[agreement])) agreement++;
            let confident = 0;
            for (const word of metadata) { if (word.confidence >= 0.8 && word.end <= duration - 250) confident++; else break; }
            const count = Math.min(candidate.length - 1, Math.max(agreement, confident));
            this.confirmed = [...this.confirmed, ...candidate.slice(this.confirmed.length, count)];
            this.compose(candidate);
        }
        this.previous = candidate; this.streaming = [];
    }
    get text(): string { return this.hypothesis.join(' '); }
}

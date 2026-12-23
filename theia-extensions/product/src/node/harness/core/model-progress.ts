import { randomUUID } from 'crypto';
import { ModelResponsePreview } from '../../../common/task-service';
/** Provisional display data is separate from durable, validated conversation history. */
export interface ModelProgressStore {
    begin(taskId: string, runId: string): ModelResponsePreview;
    text(taskId: string, id: string, text: string): boolean;
    finish(taskId: string, id: string): void;
    interrupt(taskId: string): void;
    get(taskId: string): ModelResponsePreview | undefined;
}
export class MemoryModelProgress implements ModelProgressStore {
    private readonly previews = new Map<string, ModelResponsePreview>();
    begin(taskId: string, runId: string): ModelResponsePreview {
        const value: ModelResponsePreview = { id: randomUUID(), runId, text: '', state: 'waiting', startedAt: Date.now() };
        this.previews.set(taskId, value); return { ...value };
    }
    text(taskId: string, id: string, text: string): boolean {
        const value = this.previews.get(taskId);
        if (!value || value.id !== id || value.state === 'interrupted' || text.length > 100000) return false;
        value.text = text; value.state = 'streaming'; return true;
    }
    finish(taskId: string, id: string): void { if (this.previews.get(taskId)?.id === id) this.previews.delete(taskId); }
    interrupt(taskId: string): void { const value = this.previews.get(taskId); if (value?.text) value.state = 'interrupted'; else this.previews.delete(taskId); }
    get(taskId: string): ModelResponsePreview | undefined { const value = this.previews.get(taskId); return value ? { ...value } : undefined; }
}

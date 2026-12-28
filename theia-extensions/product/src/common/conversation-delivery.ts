import { ConversationDocument, ConversationEntry } from './conversation-service';
/** Delivery policy is shared by channel publishers; it never grants permissions. */
export interface ConversationDeliveryPolicy { historyLimit: number; }
export const DefaultConversationDeliveryPolicy: Readonly<ConversationDeliveryPolicy> = Object.freeze({ historyLimit: 20 });
/** Prioritize actionable decisions without changing the chronological source document. */
export function orderConversationDelivery(entries: readonly ConversationEntry[]): ConversationEntry[] {
    const priority = (entry: ConversationEntry) => entry.actions.some(action => action.operation.kind === 'interaction') ? 0
        : entry.kind === 'error' ? 1
        : entry.actions.some(action => action.operation.kind !== 'cancel') ? 2 : 3;
    return entries.map((entry, index) => ({ entry, index })).sort((a, b) => priority(a.entry) - priority(b.entry) || a.index - b.index).map(item => item.entry);
}

export const conversationEntryNeedsAttention = (entry: ConversationEntry): boolean => entry.kind === 'error' || entry.actions.some(action => action.operation.kind !== 'cancel');
export const conversationNeedsAttention = (document: ConversationDocument): boolean => document.work.pending.length > 0 || document.entries.some(conversationEntryNeedsAttention) || document.actions.some(action => action.operation.kind !== 'cancel');

/** Keep the source chronology intact; adapters place active work outside their scrolling transcript. */
export function conversationTranscriptEntries(document: ConversationDocument): ConversationEntry[] {
    const current = new Set([...document.work.pending.map(entry=>entry.id), ...document.work.queuedEntryIds]);
    return document.entries.filter(entry=>!current.has(entry.id));
}

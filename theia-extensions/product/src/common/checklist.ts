export type ChecklistStatus = 'pending' | 'in_progress' | 'implemented' | 'done' | 'blocked' | 'deferred';
export interface ChecklistItem { id: string; text: string; status: ChecklistStatus; evidence: string; }
export const checklistStatusLabels: Record<ChecklistStatus, string> = {
    pending: 'Pending', in_progress: 'In progress', implemented: 'Implemented', done: 'Done', blocked: 'Blocked', deferred: 'Deferred'
};
export type ChecklistSection = { kind: 'markdown'; text: string } | { kind: 'checklist'; items: ChecklistItem[] };

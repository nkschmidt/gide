/** Channel-neutral content. Compact clients may omit diagnostic blocks. */
export type ConversationBlock = ({kind:'markdown'|'text'|'code';text:string;language?:string} | {kind:'details';title:string;blocks:ConversationBlock[]} | {kind:'checklist';items:import('./checklist').ChecklistItem[];stale?:boolean}) & {importance?:'diagnostic'};

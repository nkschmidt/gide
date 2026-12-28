import * as React from '@theia/core/shared/react';
import { ConversationEntry, ConversationWorkState } from '../common/conversation-service';

/** A stable composer-adjacent view, using the same guarded controls as the transcript. */
export function ConversationWorkPanel({work,renderEntry}:{work:ConversationWorkState;renderEntry:(entry:ConversationEntry)=>React.ReactNode}):React.ReactElement|null {
    if(!work.pending.length&&!work.queue.length)return null;
    return <section className="chat-work-panel" aria-label="Pending actions">
        {!!work.pending.length&&<><div className="chat-work-heading" role="status">Needs your attention <span>{work.pending.length}</span></div><div className="chat-work-pending">{work.pending.map(entry=><div key={entry.id}>{renderEntry(entry)}</div>)}</div></>}
        {!!work.queue.length&&<details className="chat-work-queue"><summary>{work.queue.length} {work.queue.length===1?'action':'actions'} queued</summary><ul>{work.queue.map(item=><li key={item.id}><strong>{item.title}</strong>{item.target&&<span>{item.target}</span>}{item.environment&&<small>{item.environment}</small>}</li>)}</ul></details>}
    </section>;
}

import * as React from '@theia/core/shared/react';
import { ConversationEntry,ConversationBlock,ConversationOperation } from '../common/conversation-service';
import { ChatPanel,ChatToolCard,ChatDisclosure,ChatCodeBlock } from './chat-tool-card';
import { ChatMarkdown } from './chat-markdown';
import { ProjectButton } from './project-button';
/** IDE renderer for the same semantic document consumed by external chat adapters. */
export function ConversationCard({entry,busy,onAction,onLink}:{entry:ConversationEntry;busy:boolean;onAction:(operation:ConversationOperation)=>void;onLink:(href:string)=>void}){
    const blocks=(values:ConversationBlock[]):React.ReactNode=>values.map((block,index)=>block.kind==='details'?<ChatDisclosure title={block.title} key={index}>{blocks(block.blocks)}</ChatDisclosure>:block.kind==='code'?<ChatCodeBlock key={index} text={block.text} language={block.language}/>:block.kind==='markdown'?<ChatMarkdown key={index} text={block.text} onLink={onLink}/>:<p key={index}>{block.text}</p>);
    const actions=entry.actions.length?<div className="chat-action-buttons">{entry.actions.map(action=><ProjectButton key={action.id} variant={action.style==='primary'?'primary':'secondary'} disabled={busy} onClick={()=>onAction(action.operation)}>{action.label}</ProjectButton>)}</div>:undefined;
    if(entry.kind==='message'||entry.kind==='preview')return <article className={entry.role==='user'?'chat-user-message':'chat-assistant-message'} aria-busy={entry.kind==='preview'}><div className="chat-message-author">{entry.title}</div>{blocks(entry.blocks)}<time>{new Date(entry.createdAt).toLocaleTimeString('en',{hour:'2-digit',minute:'2-digit',hour12:false})}</time></article>;
    if(entry.kind==='tool')return <ChatToolCard activity={entry.activity?.label} environment={entry.environment} target={entry.target} title={entry.title} status={entry.status||''} expanded={!!entry.actions.length||['Stopped with an error','Has errors'].includes(entry.status||'')} actions={actions}>{blocks(entry.blocks)}</ChatToolCard>;
    return <ChatPanel className="chat-question"><h3>{entry.title}</h3>{blocks(entry.blocks)}{actions}{entry.status&&<small>{entry.status}</small>}</ChatPanel>;
}

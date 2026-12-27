import * as React from '@theia/core/shared/react';
import { Task,taskActivity } from '../common/task-service';
/** Compact navigation shared by ordinary and scheduled tasks. */
export function TaskListItem({task,title=task.title,detail,active,onSelect}:{task:Task;title?:string;detail?:string;active:boolean;onSelect:()=>void}){
    const activity=taskActivity(task);
    return <button title={title} aria-current={active?'page':undefined} className={`chat-history-item${active?' active':''}`} onClick={onSelect}><div className="chat-task-copy"><strong>{title}</strong>{detail&&<small>{detail}</small>}</div>{activity==='working'?<span className="chat-task-spinner" role="status" aria-label="Working"/>:activity==='attention'?<span className="chat-task-attention" role="status" aria-label="Needs your attention"/>:null}</button>;
}

import { InteractionResponse, InteractionRequest } from './interaction';
import { TaskSnapshot, Task, MessageOrigin } from './task-service';
export const ConversationService = Symbol('ConversationService');
export const ConversationServicePath = '/services/governed-conversations';
export type ConversationOperation = {kind:'open-task';taskId:string} | {kind:'message';text:string;requestId:string;origin?:MessageOrigin} | {kind:'interaction';id:string;guard:string;response:InteractionResponse} | {kind:'resume'} | {kind:'cancel'} | {kind:'complete';acceptanceRevision?:number} | {kind:'workflow';id:string} | {kind:'followup';id:string;requestId:string} | {kind:'read-files';paths:string[]};
export interface ConversationCommand { taskId:string;executionId:string;operation:ConversationOperation; }
/** One input boundary for every human client. Transports authenticate their actor before dispatch. */
export interface ConversationService {
    list(project:string):Promise<Task[]>;
    create(project:string,requestId?:string):Promise<Task>;
    open(project:string,taskId:string):Promise<Task>;
    snapshot(taskId:string,executionId?:string,history?:import('./task-service').TaskHistoryRequest):Promise<TaskSnapshot>;
    dispatch(project:string,command:ConversationCommand):Promise<void>;
    followUps(taskId:string):Promise<import('./task-continuation').TaskContinuationOption[]>;
}
export function interactionGuard(request:InteractionRequest):string { return JSON.stringify([request.id,request.createdAt,request.revision??null,request.approvalId??null]); }
export interface ConversationAction { id:string;label:string;style:'primary'|'secondary'|'danger';operation:ConversationOperation; }
import type { ConversationBlock } from './conversation-content';
export type { ConversationBlock } from './conversation-content';
export interface ConversationEntry { activity?:import('./task-service').ActionActivity; origin?:MessageOrigin; id:string;createdAt:number;role:'user'|'assistant'|'system';kind:'message'|'tool'|'interaction'|'workflow'|'error'|'preview';title:string;target?:string;environment?:string;status?:string;blocks:ConversationBlock[];actions:ConversationAction[];replaces?:string; }
/** Current human decisions and deferred execution metadata, independent of transcript pagination. */
export interface ConversationWorkState {
    pending: ConversationEntry[];
    queue: { id: string; title: string; target?: string; environment?: string }[];
    queuedEntryIds: string[];
}
export interface ConversationDocument {history?:import('./task-service').TaskHistoryPage;taskId:string;executionId:string;title:string;state:string;readOnly:boolean;entries:ConversationEntry[];actions:ConversationAction[];work:ConversationWorkState;}
export type ConversationPublication = {mode:'recent'|'attention'|'pending'} | {mode:'history';before?:string;requestId?:string};
/** An adapter displays semantic documents; application state and commands remain transport-neutral. */
export interface ConversationAdapter { readonly id:string; failureScope?(error:unknown):'channel'|'conversation'; publish(document:ConversationDocument,signal:AbortSignal,publication?:ConversationPublication):Promise<void>; }

export const TelegramService=Symbol('TelegramService');
export const TelegramServicePath='/services/governed-telegram';
export interface TelegramSettings { retryAt?:number;project:string;revision:string|null;enabled:boolean;userId:string;tokenConfigured:boolean;botUsername?:string;state:'disabled'|'connecting'|'ready'|'waiting'|'error';message:string;}
export interface TelegramInput {enabled:boolean;userId:string;token?:string;}
export interface TelegramService { get(project:string):Promise<TelegramSettings>;save(project:string,input:TelegramInput,revision:string|null):Promise<TelegramSettings>;remove(project:string,revision:string):Promise<void>;check(project:string):Promise<TelegramSettings>; }

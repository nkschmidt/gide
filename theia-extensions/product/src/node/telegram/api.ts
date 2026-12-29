export interface TelegramMessage {message_id:number;message_thread_id?:number;date:number;from?:{id:number};chat:{id:number;type:string};text?:string;reply_to_message?:{message_id:number};voice?:{file_id:string;file_size?:number;duration:number;mime_type?:string};}
export interface TelegramUpdate {update_id:number;message?:TelegramMessage;callback_query?:{id:string;from:{id:number};message?:TelegramMessage;data?:string};}
export interface TelegramApi {call<T>(method:string,args:Record<string,unknown>,signal:AbortSignal):Promise<T>;download(fileId:string,signal:AbortSignal):Promise<Uint8Array>;}
export class TelegramRateLimitError extends Error {
    constructor(readonly retryAt:number,now=Date.now()){super('Telegram is limiting requests. Retrying in '+Math.max(1,Math.ceil((retryAt-now)/1000))+' seconds.');this.name='TelegramRateLimitError';}
}
export class TelegramApiError extends Error {
    constructor(message:string,readonly scope:'channel'|'conversation'){super(message);this.name='TelegramApiError';}
}
export class TelegramMessageUnavailableError extends Error {
    constructor(){super('The Telegram message is no longer editable.');this.name='TelegramMessageUnavailableError';}
}
export class TelegramHttpApi implements TelegramApi {
    private retryAt=0;
    constructor(private readonly token:string,private readonly request:typeof fetch=fetch){}
    async call<T>(method:string,args:Record<string,unknown>,signal:AbortSignal):Promise<T>{
        if(this.retryAt>Date.now())throw new TelegramRateLimitError(this.retryAt);
        if(!/^[a-zA-Z]+$/.test(method))throw Error('Invalid Telegram operation.');
        try{const response=await this.request('https://api.telegram.org/bot'+this.token+'/'+method,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(args),signal:AbortSignal.any([signal,AbortSignal.timeout(35000)]),redirect:'error'});const text=await boundedBody(response,2000000);const data=JSON.parse(new TextDecoder().decode(text));if(!data.ok){if(data.error_code===429||response.status===429){const seconds=data.parameters?.retry_after;this.retryAt=Date.now()+((Number.isSafeInteger(seconds)&&seconds>0&&seconds<=86400)?seconds:30)*1000;throw new TelegramRateLimitError(this.retryAt);}if(method.startsWith('editMessage')&&data.error_code===400&&typeof data.description==='string'&&data.description.includes('message is not modified'))return true as T;if(method.startsWith('editMessage')&&data.error_code===400&&typeof data.description==='string'&&/message to edit not found|message can(?:not|'t) be edited|message_id_invalid/i.test(data.description))throw new TelegramMessageUnavailableError();throw Error('http-'+(data.error_code||response.status||500));}return data.result as T;}
        catch(error){signal.throwIfAborted();if(error instanceof TelegramRateLimitError||error instanceof TelegramMessageUnavailableError)throw error;const code=error instanceof Error&&/^http-\d+$/.test(error.message)?Number(error.message.slice(5)):0;throw new TelegramApiError(code===401?'Telegram rejected the bot token. Save a valid token.':code===403?'Open your bot in Telegram and send /start, then retry.':code===409?'This bot is receiving updates elsewhere or has a webhook. Stop the other client or remove its webhook.':code===429?'Telegram rate limit reached. Delivery will resume shortly.':'Telegram is unavailable. Delivery will retry while the IDE is running.',code===400?'conversation':'channel');}
    }
    async download(fileId:string,signal:AbortSignal):Promise<Uint8Array>{
        const file=await this.call<{file_path:string;file_size?:number}>('getFile',{file_id:fileId},signal);
        if(typeof file.file_path!=='string'||! /^[A-Za-z0-9_./-]+$/.test(file.file_path)||file.file_path.split('/').some(part=>part==='..')||file.file_path.startsWith('/')||(file.file_size||0)>4*1024*1024)throw Error('Voice file is invalid or too large.');
        try{const response=await this.request('https://api.telegram.org/file/bot'+this.token+'/'+file.file_path,{signal:AbortSignal.any([signal,AbortSignal.timeout(30000)]),redirect:'error'});if(!response.ok)throw Error('download');return await boundedBody(response,4*1024*1024);}catch{signal.throwIfAborted();throw Error('Could not download the Telegram voice message.');}
    }
}
async function boundedBody(response:Response,limit:number):Promise<Uint8Array>{if(Number(response.headers.get('content-length'))>limit)throw Error('size');const reader=response.body?.getReader();if(!reader)throw Error('body');const parts:Uint8Array[]=[];let total=0;try{for(;;){const {value,done}=await reader.read();if(done)break;total+=value.length;if(total>limit)throw Error('size');parts.push(value);}}finally{await reader.cancel();}const result=new Uint8Array(total);let offset=0;for(const part of parts){result.set(part,offset);offset+=part.length;}return result;}

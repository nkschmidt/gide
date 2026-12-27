import { DatabaseSync } from 'node:sqlite';
import { mkdirSync,chmodSync } from 'fs';
import { dirname,join } from 'path';
import { realpath,access } from 'fs/promises';
import { randomUUID } from 'crypto';
import { SecretStore,SystemSecretStore } from '../environments/secret-store';
import { projectMutations } from '../harness/storage/mutation-queue';
import { TelegramInput } from '../../common/telegram-service';
export interface TelegramBinding {id:string;project:string;revision:string;enabled:boolean;userId:string;secret:string;botId:string;botUsername:string;createdAt:number;}
/** Credentials never enter the metadata database, task context or delivery records. */
export class TelegramRepository {
    private readonly db:DatabaseSync;
    constructor(file:string,readonly secrets:SecretStore=new SystemSecretStore()){mkdirSync(dirname(file),{recursive:true,mode:0o700});this.db=new DatabaseSync(file);chmodSync(file,0o600);this.db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS telegram_bindings(project TEXT PRIMARY KEY,body TEXT NOT NULL); CREATE TABLE IF NOT EXISTS telegram_state(binding TEXT NOT NULL,key TEXT NOT NULL,body TEXT NOT NULL,PRIMARY KEY(binding,key));');}
    close(){this.db.close();}
    async project(value:string){if(typeof value!=='string'||value.length>4096)throw Error('Invalid project.');const root=await realpath(value);await access(join(root,'project.theia-workspace'));return root;}
    list():TelegramBinding[]{return this.db.prepare('SELECT body FROM telegram_bindings').all().map(row=>JSON.parse(String(row.body)));}
    get(project:string):TelegramBinding|undefined{return this.list().find(row=>row.project===project);}
    async token(binding:TelegramBinding){try{return await this.secrets.get(binding.project,binding.secret);}catch{throw Error('Telegram token is unavailable. Unlock the system credential store or save the token again.');}}
    async save(project:string,input:TelegramInput,expected:string|null,identify:(token:string)=>Promise<{id:string;username:string}>):Promise<TelegramBinding>{
        project=await this.project(project);return projectMutations.run('telegram-bindings',async()=>{
            if(!input||Object.keys(input).some(key=>!['enabled','userId','token'].includes(key))||typeof input.enabled!=='boolean'||typeof input.userId!=='string'||!/^\d{1,16}$/.test(input.userId)||!Number.isSafeInteger(Number(input.userId))||Number(input.userId)<=0)throw Error('Enter your numeric Telegram user ID.');
            if(input.token!==undefined&&(typeof input.token!=='string'||!/^\d{5,20}:[A-Za-z0-9_-]{20,200}$/.test(input.token)))throw Error('Enter a valid bot token.');
            const previous=this.get(project);if((previous?.revision||null)!==expected)throw Error('Telegram settings changed. Reload before saving.');
            const token=input.token||(previous&&await this.token(previous));if(!token)throw Error('Enter the bot token.');const bot=await identify(token);
            if(this.list().some(row=>row.project!==project&&row.enabled&&input.enabled&&row.botId===bot.id))throw Error('This bot is already enabled in another project on this IDE. Use a separate bot or disable the other connection.');
            const revision=randomUUID(),secret='telegram:'+revision;await this.secrets.set(project,secret,token);
            const samePeer=previous?.botId===bot.id&&previous.userId===String(Number(input.userId));
            const next:TelegramBinding={id:samePeer?previous.id:randomUUID(),project,revision,enabled:input.enabled,userId:String(Number(input.userId)),secret,botId:bot.id,botUsername:bot.username,createdAt:samePeer?previous.createdAt:Date.now()};
            try{this.db.prepare('INSERT OR REPLACE INTO telegram_bindings VALUES(?,?)').run(project,JSON.stringify(next));}catch(error){await this.secrets.remove(project,secret);throw error;}
            if(previous){if(!samePeer)this.db.prepare('DELETE FROM telegram_state WHERE binding=?').run(previous.id);await this.secrets.remove(project,previous.secret);}return next;
        });
    }
    async remove(project:string,revision:string){project=await this.project(project);await projectMutations.run('telegram-bindings',async()=>{const row=this.get(project);if(!row||row.revision!==revision)throw Error('Telegram settings changed. Reload before removing.');await this.secrets.remove(project,row.secret);this.db.prepare('DELETE FROM telegram_bindings WHERE project=?').run(project);this.db.prepare('DELETE FROM telegram_state WHERE binding=?').run(row.id);});}
    state<T>(binding:string,key:string):T|undefined{const row=this.db.prepare('SELECT body FROM telegram_state WHERE binding=? AND key=?').get(binding,key);return row?JSON.parse(String(row.body)):undefined;}
    put(binding:string,key:string,value:unknown){this.db.prepare('INSERT OR REPLACE INTO telegram_state VALUES(?,?,?)').run(binding,key,JSON.stringify(value));}
    claim(binding:string,id:string):boolean{return this.db.prepare('INSERT OR IGNORE INTO telegram_state VALUES(?,?,?)').run(binding,'input:'+id,JSON.stringify({state:'claimed',at:Date.now()})).changes===1;}
    releaseClaim(binding:string,id:string){this.db.prepare("DELETE FROM telegram_state WHERE binding=? AND key=? AND json_extract(body,'$.state')='claimed'").run(binding,'input:'+id);}
    callback(binding:string,revision:string,command:unknown):string{const id=randomUUID();this.put(binding,'button:'+id,{revision,command,expires:Date.now()+7*86400000});return id;}
    button<T>(binding:string,revision:string,id:string):T{if(!/^[a-f0-9-]{36}$/.test(id))throw Error('Invalid button.');const value=this.state<{revision:string;command:T;expires:number}>(binding,'button:'+id);if(!value||value.revision!==revision||value.expires<Date.now())throw Error('This button expired. Open the task again.');return value.command;}
    prune(binding:string){this.db.prepare("DELETE FROM telegram_state WHERE binding=? AND ((key LIKE 'button:%' AND json_extract(body,'$.expires')<?) OR (key LIKE 'input:%' AND json_extract(body,'$.at')<?) OR (key LIKE 'history-delivery:%' AND json_extract(body,'$.at')<?))").run(binding,Date.now(),Date.now()-7*86400000,Date.now()-7*86400000);}
}

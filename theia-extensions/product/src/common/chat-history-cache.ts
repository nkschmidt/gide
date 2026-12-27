import { TaskSnapshot } from './task-service';
const merge=<T extends {id:string;createdAt:number}>(older:T[],latest:T[]):T[]=>[...new Map([...older,...latest].map(item=>[item.id,item])).values()].sort((a,b)=>a.createdAt-b.createdAt);
/** Keeps a bounded live page until the viewport starts browsing earlier records. */
export class ChatHistoryCache {
    private latest?:TaskSnapshot;
    private retained?:Pick<TaskSnapshot,'messages'|'actions'|'interactions'>;
    private expanded=false;
    cursor?:string;
    reset():void{this.latest=undefined;this.retained=undefined;this.expanded=false;this.cursor=undefined;}
    private same(snapshot:TaskSnapshot):boolean{return !!this.latest&&snapshot.task.id===this.latest.task.id&&(snapshot.execution?.id||snapshot.task.executionId)===(this.latest.execution?.id||this.latest.task.executionId);}
    private retain(snapshot:Pick<TaskSnapshot,'messages'|'actions'|'interactions'>):void{
        this.retained={messages:merge(this.retained?.messages||[],snapshot.messages),actions:merge(this.retained?.actions||[],snapshot.actions),interactions:merge(this.retained?.interactions||[],snapshot.interactions)};
    }
    update(snapshot:TaskSnapshot):TaskSnapshot{
        if(!this.same(snapshot))this.reset();
        if(this.expanded&&this.latest)this.retain(this.latest);
        this.latest=snapshot;if(!this.expanded)this.cursor=snapshot.history?.nextBefore;
        return this.view();
    }
    /** Pin the visible page while an older-page request and live refresh overlap. */
    beginBrowsing():void{if(this.latest){this.expanded=true;this.retain(this.latest);}}
    prepend(snapshot:TaskSnapshot):TaskSnapshot{
        if(!this.same(snapshot))throw Error('History page belongs to another task execution.');
        this.expanded=true;this.retain(snapshot);this.cursor=snapshot.history?.nextBefore;return this.view();
    }
    private view():TaskSnapshot{
        const latest=this.latest!;if(!this.retained)return latest;
        return{...latest,messages:merge(this.retained.messages,latest.messages),actions:merge(this.retained.actions,latest.actions),interactions:merge(this.retained.interactions,latest.interactions),...(latest.history?{history:{...latest.history,hasMore:!!this.cursor,nextBefore:this.cursor}}:{})};
    }
}

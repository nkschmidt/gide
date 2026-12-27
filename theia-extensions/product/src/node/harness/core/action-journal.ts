import { Action, Run } from '../../../common/task-service';
import type { HarnessStore } from './contracts';
/** Durable tool-call/result pairing. Recovery records uncertainty; it never replays an operation. */
export class ActionJournal {
    constructor(private readonly store: HarnessStore) { }
    result(action: Action, result: string): void {
        if (this.store.run(action.runId).kind !== 'model') return;
        const existing = new Set(this.store.messageRecords(action.taskId,action.executionId).map(message => message.id));
        const batch = action.modelTurn === undefined ? [action] : this.store.actionRecords(action.runId).filter(item => item.modelTurn === action.modelTurn);
        for (const item of batch) {
            if (!['succeeded','failed','denied','cancelled','interrupted'].includes(item.state)) break;
            const id = `result:${item.id}`; if (existing.has(id)) continue;
            const text = item.id === action.id ? result : this.store.action(item.id).result ?? JSON.stringify({ error: item.error || 'No stored result is available. Do not assume the action succeeded.' });
            this.store.putMessage({ id, taskId:item.taskId, runId:item.runId, role:'tool', text, callId:item.callId, createdAt:Date.now() });
        }
    }
    interrupt(run: Run): void {
        const actions = this.store.actionRecords(run.id), interrupted = new Set<string>();
        for (const action of actions) {
            if (!['requested','preparing','running','awaiting_approval','waiting'].includes(action.state)) continue;
            const execution = ['requested','preparing','awaiting_approval'].includes(action.state) ? 'not_started' : 'unknown';
            delete action.activity;action.state='interrupted'; action.updatedAt=Date.now(); action.outcome={status:'cancelled'};
            action.error=execution==='not_started' ? 'The run stopped before this action started. It was not executed. Propose a fresh action if still needed.' : 'The run stopped while this action was in progress. Its effects may already have occurred. Inspect current state before proposing another action.';
            const result=JSON.stringify({state:'interrupted',execution,error:action.error});
            this.store.putAction({...action,result}); interrupted.add(action.id);
            for(const approval of this.store.approvals(action.id).filter(item=>item.state==='pending')) {approval.state='revoked';this.store.putApproval(approval);}
            this.store.event(run.taskId,run.id,'action.interrupted',{actionId:action.id,execution});
        }
        for(const request of this.store.interactions(run.taskId,run.executionId).filter(item=>item.state==='pending'&&!!item.actionId&&interrupted.has(item.actionId))) {request.state='invalidated';request.resolvedAt=Date.now();this.store.putInteraction(request);}
        if(run.kind!=='model')return;
        const existing=new Set(this.store.messageRecords(run.taskId,run.executionId).filter(message=>message.role==='tool').map(message=>message.callId));
        for(const action of actions)if(!existing.has(action.callId))this.result(action,this.store.action(action.id).result??JSON.stringify({state:'interrupted',error:action.error||'No stored result is available. Do not assume the action succeeded.'}));
    }
}

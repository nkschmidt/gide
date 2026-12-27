import { WorkflowSummary } from './workflow-service';
/** A continuation selects an execution mode, never an authorization policy. */
export type TaskContinuationOption = ({kind:'workflow'} & WorkflowSummary) | {kind:'conversation';id:'chat';name:string;description:string};
export const ConversationContinuation: TaskContinuationOption = Object.freeze({kind:'conversation',id:'chat',name:'Continue without workflow',description:'Continue working in this task without ordered workflow steps. Tool policies and approvals still apply.'});

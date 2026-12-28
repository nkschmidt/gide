import { Action, ActionPresentation } from '../../../common/task-service';
/** Implementations own transport presentation and structured outcome semantics. */
export interface ToolResultSemantics {
    actions?(action:Action):import('../../../common/conversation-service').ConversationAction[];
    project?(action:Action):ActionPresentation;
    conversation?(action:Omit<Action,'prepared'|'presentation'|'handoff'|'content'>):import('../../../common/conversation-content').ConversationBlock[];
    outcome?(action:Action):import('../../../common/task-service').ExecutionOutcome;
    handoff?(action:Action):Record<string,unknown>|undefined;
}
export function presentAction(action:Action,semantics?:ToolResultSemantics):Action {
    const {prepared,presentation,handoff,content,controls,...view}={...action,...(semantics?.project?{presentation:semantics.project(action)}:{})};
    if(presentation?.omitResult)delete view.result;
    const publicView={...view,...(presentation?.args?{args:presentation.args}:{}),...(presentation?.readFiles?{readFiles:presentation.readFiles}:{})};
    return {...publicView,...(semantics?.actions?{controls:semantics.actions(action)}:{}),...(semantics?.conversation?{content:semantics.conversation(publicView)}:{})};
}

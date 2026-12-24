import { Action, ActionPresentation } from '../../../common/task-service';
/** Implementations own transport presentation and structured outcome semantics. */
export interface ToolResultSemantics {
    project?(action:Action):ActionPresentation;
    outcome?(action:Action):import('../../../common/task-service').ExecutionOutcome;
    handoff?(action:Action):Record<string,unknown>|undefined;
}
export function presentAction(action:Action):Action {
    const {prepared,presentation,handoff,...view}=action;
    if(presentation?.omitResult)delete view.result;
    return {...view,...(presentation?.args?{args:presentation.args}:{}),...(presentation?.readFiles?{readFiles:presentation.readFiles}:{})};
}

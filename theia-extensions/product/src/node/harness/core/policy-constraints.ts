import { createHash } from 'crypto';
import { Action } from '../../../common/task-service';
import { ToolContext, ToolExecutor, Policy } from './contracts';
import { ToolAccess, PolicyVerdict, combineAccess } from './tool-access';
/** Independently configured capability providers may restrict, never relax, the installed tool policy. */
export interface ToolPolicyConstraint { readonly id:string; evaluate(action:Action,context:ToolContext):Promise<{decision:'allow'|'ask'|'deny';revision:string}>; }
export async function evaluateToolPolicy(policy:Policy, action:Action, access:ToolAccess, executor:ToolExecutor, context:ToolContext):Promise<PolicyVerdict>{
    const base=await policy.evaluate(action,access,context);if(!executor.policyConstraints?.length)return base;
    if(executor.policyConstraints.length>10||new Set(executor.policyConstraints.map(c=>c.id)).size!==executor.policyConstraints.length)throw new Error('Invalid tool policy constraints.');
    const constraints=[];for(const constraint of executor.policyConstraints){const result=await constraint.evaluate(action,context);if(!['allow','ask','deny'].includes(result.decision)||typeof result.revision!=='string')throw new Error('Invalid policy constraint result.');constraints.push({id:constraint.id,...result});}
    return {...base,decision:combineAccess([base.decision,...constraints.map(c=>c.decision)]),revision:createHash('sha256').update(JSON.stringify({base:base.revision,constraints})).digest('hex')};
}

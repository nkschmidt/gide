import { ScopedExecutionApprovals, ExecutionApprovalPolicy } from './execution-approvals';
import { ApprovalScope } from '../../../common/execution-approvals';
import { createHash } from 'crypto';
import { Action } from '../../../common/task-service';
import { ToolContext, ToolExecutor, Policy } from './contracts';
import { ToolAccess, PolicyVerdict, combineAccess } from './tool-access';
/** Capability providers declare their approval scope. Preauthorization covers Ask only; every Deny remains authoritative. */
export interface ToolPolicyConstraint { readonly id:string; readonly approvalScope?:ApprovalScope; evaluate(action:Action,context:ToolContext):Promise<{decision:'allow'|'ask'|'deny';revision:string}>; }
export async function evaluateToolPolicy(policy:Policy, action:Action, access:ToolAccess, executor:ToolExecutor, context:ToolContext,approvals:ExecutionApprovalPolicy=new ScopedExecutionApprovals()):Promise<PolicyVerdict>{
    const original=await policy.evaluate(action,access,context);const base={...original,decision:executor.approvalDelegation==='forbidden'?original.decision:approvals.resolve(original.decision,executor.approvalScope||'tools',context.approvalSettings)};if(!executor.policyConstraints?.length)return context.approvalSettings?{...base,revision:createHash('sha256').update(JSON.stringify({base:base.revision,grants:context.approvalSettings})).digest('hex')}:base;
    if(executor.policyConstraints.length>10||new Set(executor.policyConstraints.map(c=>c.id)).size!==executor.policyConstraints.length)throw new Error('Invalid tool policy constraints.');
    const constraints=[];for(const constraint of executor.policyConstraints){const result=await constraint.evaluate(action,context);if(!['allow','ask','deny'].includes(result.decision)||typeof result.revision!=='string')throw new Error('Invalid policy constraint result.');constraints.push({id:constraint.id,...result,decision:executor.approvalDelegation==='forbidden'?result.decision:approvals.resolve(result.decision,constraint.approvalScope,context.approvalSettings)});}
    return {...base,decision:combineAccess([base.decision,...constraints.map(c=>c.decision)]),revision:createHash('sha256').update(JSON.stringify({base:base.revision,constraints,grants:context.approvalSettings})).digest('hex')};
}

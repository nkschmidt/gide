import { ApprovalScope, ExecutionApprovals, validExecutionApprovals } from '../../../common/execution-approvals';
import { AccessDecision } from '../../../common/tool-policy';
export interface ExecutionApprovalPolicy { instructions(grants:ExecutionApprovals|undefined):string; resolve(decision:AccessDecision,scope:ApprovalScope|undefined,grants:ExecutionApprovals|undefined):AccessDecision; }
/** Preauthorization affects delegatable Ask decisions only. Deny and mandatory checks remain authoritative. */
export class ScopedExecutionApprovals implements ExecutionApprovalPolicy {
    instructions(grants:ExecutionApprovals|undefined):string{if(!grants)return '';if(!validExecutionApprovals(grants))throw new Error('Invalid execution approvals.');return `EXECUTION PREAUTHORIZATION: Tools=${grants.tools}; MCP=${grants.mcp}. Allow covers ordinary Ask decisions in this execution. Invoke the tools normally; do not ask the user to approve each covered call. Deny, validation, local analysis and secret filtering remain enforced. New executable code, additional permission grants and workflow review steps are separate consent boundaries.`;}
    resolve(decision:AccessDecision,scope:ApprovalScope|undefined,grants:ExecutionApprovals|undefined):AccessDecision {
        if(grants!==undefined&&!validExecutionApprovals(grants))throw new Error('Invalid execution approvals.');
        return decision==='ask'&&scope&&grants?.[scope]==='allow'?'allow':decision;
    }
}

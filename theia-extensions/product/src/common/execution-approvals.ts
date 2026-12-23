export type ApprovalScope = 'tools' | 'mcp';
export interface ExecutionApprovals { tools: 'inherit' | 'allow'; mcp: 'inherit' | 'allow'; }
export function validExecutionApprovals(value: unknown): value is ExecutionApprovals {
    const v = value as ExecutionApprovals;
    return !!v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).sort().join(',') === 'mcp,tools' && ['inherit','allow'].includes(v.tools) && ['inherit','allow'].includes(v.mcp);
}
/** Active grants can be narrowed; new permissions require a separately authorized launch. */
export function restrictExecutionApprovals(current:ExecutionApprovals|undefined,next:ExecutionApprovals|undefined):ExecutionApprovals|undefined {
    return current ? {tools:current.tools==='allow'&&next?.tools==='allow'?'allow':'inherit',mcp:current.mcp==='allow'&&next?.mcp==='allow'?'allow':'inherit'} : undefined;
}

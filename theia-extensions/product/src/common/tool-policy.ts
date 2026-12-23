import { RiskLevel, RiskFloors } from './tool-risk';
export type AccessDecision = 'allow' | 'ask' | 'deny';
export type ToolEffect = 'read' | 'write' | 'delete' | 'network' | 'publish' | 'execute' | 'unknown';
export interface ResourceOperation { type: string; id: string; change: 'read' | 'create' | 'update' | 'delete'; revision?: string; }
export interface OperationAnalysis { resources?: readonly ResourceOperation[]; category: string; effects: readonly ToolEffect[]; unrecognizedFlags?: readonly string[]; }
export interface AccessCategory { id: string; label: string; defaultDecision: AccessDecision; defaultMinimumRisk?: RiskLevel; riskAssessment?: boolean; auxiliary?: boolean; description?: string; }
export interface ToolPolicyDocument { schemaVersion: 1; tool: string; categories: Record<string, AccessDecision>; minimumRisk?: RiskFloors; }
export interface ToolPolicyView { reviewRequired?: boolean;
    tool: string; description: string; module: string; version: string; categories: AccessCategory[];
    definitionRevision?: string; document?: ToolPolicyDocument; revision?: string; error?: string;
}

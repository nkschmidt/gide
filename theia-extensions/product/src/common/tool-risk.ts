export const riskLevels = ['low', 'medium', 'high'] as const;
export type RiskLevel = typeof riskLevels[number];
export type RiskFloors = Record<string, RiskLevel>;
export interface ToolRiskAssessment { risk: RiskLevel; summary: string; model: string; }
export interface ToolRiskResolution { minimum: RiskLevel; assessed?: RiskLevel; effective: RiskLevel; source: 'policy' | 'assessment' | 'equal'; }
export function isRiskLevel(value: unknown): value is RiskLevel { return riskLevels.includes(value as RiskLevel); }
export function maximumRisk(levels: readonly RiskLevel[]): RiskLevel {
    if (levels.some(level => !isRiskLevel(level))) throw new Error('Invalid risk level.');
    return riskLevels[Math.max(0, ...levels.map(level => riskLevels.indexOf(level)))];
}
export function resolveToolRisk(minimum: RiskLevel, assessed?: RiskLevel): ToolRiskResolution {
    const effective = maximumRisk(assessed === undefined ? [minimum] : [minimum, assessed]);
    return { minimum, ...(assessed ? { assessed } : {}), effective, source: assessed === minimum ? 'equal' : assessed !== undefined && effective === assessed ? 'assessment' : 'policy' };
}
export function validRiskFloors(value: unknown): value is RiskFloors {
    return !!value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length <= 1200 && Object.entries(value).every(([key, level]) => /^[a-z0-9][a-z0-9_-]{0,159}$/.test(key) && isRiskLevel(level));
}

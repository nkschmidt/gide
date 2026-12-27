/** Pure context allocation. Callers supply measured costs and complete protocol boundaries. */
export interface ContextCandidate {
    through: number;
    estimatedTokens: number;
    retainedMessages: number;
}
export interface ContextPlanInput {
    capacityTokens: number;
    fixedTokens: number;
    currentTokens: number;
    triggerRatio: number;
    targetRatio: number;
    preferredRecentMessages: number;
    candidates: readonly ContextCandidate[];
}
export interface ContextPlan {
    decision: 'reuse' | 'compact' | 'overflow';
    reason: 'below_trigger' | 'headroom' | 'hard_limit' | 'no_useful_compaction' | 'fixed_overflow';
    triggerTokens: number;
    targetTokens: number;
    through?: number;
}
export interface ContextPlanner { plan(input: ContextPlanInput): ContextPlan; }
export class AdaptiveContextPlanner implements ContextPlanner {
    plan(input: ContextPlanInput): ContextPlan {
        const history = Math.max(0, input.capacityTokens - input.fixedTokens);
        const triggerTokens = Math.floor(input.fixedTokens + history * input.triggerRatio);
        const targetTokens = Math.floor(input.fixedTokens + history * input.targetRatio);
        const base = { triggerTokens, targetTokens };
        if (input.fixedTokens >= input.capacityTokens) return { ...base, decision: 'overflow', reason: 'fixed_overflow' };
        if (input.currentTokens <= triggerTokens) return { ...base, decision: 'reuse', reason: 'below_trigger' };
        const useful = input.candidates.filter(item => item.estimatedTokens < input.currentTokens);
        const targets = useful.filter(item => item.estimatedTokens <= targetTokens).sort((a, b) => a.through - b.through);
        const target = targets.find(item => item.retainedMessages >= input.preferredRecentMessages) || targets[0];
        if (target) return { ...base, decision: 'compact', reason: 'headroom', through: target.through };
        if (input.currentTokens <= input.capacityTokens) return { ...base, decision: 'reuse', reason: 'no_useful_compaction' };
        const best = useful.sort((a, b) => a.estimatedTokens - b.estimatedTokens || b.through - a.through)[0];
        return best ? { ...base, decision: 'compact', reason: 'hard_limit', through: best.through } : { ...base, decision: 'overflow', reason: 'hard_limit' };
    }
}

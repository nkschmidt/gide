import { ModelTurnPolicy } from './contracts';
/** Provider-neutral defaults; explicit user requests always determine the required detail. */
export function responseGuidance(policy: ModelTurnPolicy): string {
    return policy.responseStyle === 'concise' ? 'Keep user-facing replies brief by default: result, essential evidence, risks and next steps. Expand for requested detail or accuracy. Do not shorten tool payloads or research coverage.' : '';
}

/** Generic review content supplied by capability implementations, rendered by the shared chat card. */
export interface CapabilityReview {
    kind:'capability'; title:string; target:string; summary:string;
    payload:Record<string,unknown>; warning?:string;
}

import { AsyncLocalStorage } from 'async_hooks';
import { EnvironmentSnapshot } from '../../../common/environment-service';
export interface ExecutionEnvironmentScope { preflightReviewed?: boolean; locallyReviewed?: boolean; reviewedOutput?: boolean; snapshot: EnvironmentSnapshot; variables: NodeJS.ProcessEnv; secrets: string[]; mask(text: string): string; cleanOutput(text: string, signal: AbortSignal): Promise<string>; }
const storage = new AsyncLocalStorage<ExecutionEnvironmentScope>();
export const currentEnvironment = (): ExecutionEnvironmentScope | undefined => storage.getStore();
export function withLocalOutputReview<T>(operation: () => Promise<T>): Promise<T> { const scope = storage.getStore(); return scope ? storage.run({ ...scope, locallyReviewed: true }, operation) : operation(); }
export function withPreflightOutput<T>(operation: () => Promise<T>): Promise<T> { const scope=storage.getStore(); return scope ? storage.run({ ...scope, preflightReviewed: true }, operation) : operation(); }
export function publishReviewedOutput(operation: () => void): void { const scope=storage.getStore(); if(scope)storage.run({...scope,reviewedOutput:true},operation); else operation(); }

export function runWithEnvironment<T>(scope:ExecutionEnvironmentScope,operation:()=>Promise<T>):Promise<T>{return storage.run(scope,operation);}

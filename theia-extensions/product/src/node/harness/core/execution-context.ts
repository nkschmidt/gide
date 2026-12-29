import { AsyncLocalStorage } from 'async_hooks';
import { EnvironmentSnapshot } from '../../../common/environment-service';
export interface ExecutionEnvironmentScope { projectPath: string; maskedOutput?: boolean; snapshot: EnvironmentSnapshot; variables: NodeJS.ProcessEnv; secrets: string[]; mask(text: string): string; }
const storage = new AsyncLocalStorage<ExecutionEnvironmentScope>();
export const currentEnvironment = (): ExecutionEnvironmentScope | undefined => storage.getStore();
/** New invocations and model runs must not inherit another tool's profile. */
export function withoutEnvironment<T>(operation: () => T): T { return storage.exit(operation); }
export function publishMaskedOutput<T>(operation: () => T): T { const scope=storage.getStore(); return scope ? storage.run({...scope,maskedOutput:true},operation) : operation(); }

export function runWithEnvironment<T>(scope:ExecutionEnvironmentScope,operation:()=>Promise<T>):Promise<T>{return storage.run(scope,operation);}

import { EnvironmentProfile, EnvironmentSnapshot } from '../../../common/environment-service';
import { ToolDefinition } from './contracts';
import { SafeToolError } from './tool-errors';
import { withoutEnvironment } from './execution-context';
/** The engine sees metadata and a scoped lifecycle interface, never the secret repository. */
export interface ToolEnvironments {
    profiles(project:string):Promise<EnvironmentProfile[]>;
    snapshot(project:string,id:string):Promise<EnvironmentSnapshot>;
    instructions(project:string):Promise<string>;
    definitions(project:string,definitions:ToolDefinition[]):Promise<ToolDefinition[]>;
    run<T>(project:string,snapshot:EnvironmentSnapshot,signal:AbortSignal,operation:()=>Promise<T>):Promise<T>;
}

/** Use the selected, revision-bound profile for every phase of an invocation. */
export async function runToolEnvironment<T>(environments: ToolEnvironments | undefined, project: string, snapshot: EnvironmentSnapshot | undefined, signal: AbortSignal, operation: () => Promise<T>): Promise<T> {
    signal.throwIfAborted();
    if (!snapshot) return withoutEnvironment(operation);
    if (!environments) throw new SafeToolError('The selected environment is unavailable. Request a fresh action.');
    return environments.run(project, snapshot, signal, operation);
}

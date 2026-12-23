import { EnvironmentProfile, EnvironmentSnapshot } from '../../../common/environment-service';
import { ToolDefinition } from './contracts';
/** The engine sees metadata and a scoped launch interface, never the secret repository. */
export interface ToolEnvironments {
    profiles(project:string):Promise<EnvironmentProfile[]>;
    snapshot(project:string,id:string):Promise<EnvironmentSnapshot>;
    instructions(project:string):Promise<string>;
    definitions(project:string,definitions:ToolDefinition[]):Promise<ToolDefinition[]>;
    run<T>(project:string,snapshot:EnvironmentSnapshot,signal:AbortSignal,operation:()=>Promise<T>):Promise<T>;
}

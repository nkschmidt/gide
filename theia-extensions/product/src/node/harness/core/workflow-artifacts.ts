import { SafeToolError } from './tool-errors';
export interface ArtifactScope { repository:string; paths:string[]; baseBranch?:string; }
export interface WorkflowArtifactSource {
    read(project:string,path:string):Promise<{path:string;digest:string;scope:ArtifactScope[]}>;
}
export const noWorkflowArtifacts:WorkflowArtifactSource={read:async()=>{throw new SafeToolError('No workflow artifact provider is installed.');}};

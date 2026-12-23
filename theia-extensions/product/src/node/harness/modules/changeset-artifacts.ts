import { WorkflowArtifactSource } from '../core/workflow-artifacts';
import { ChangeSetStore } from './changesets';
import { SafeToolError } from '../core/tool-errors';
/** Maps project ChangeSets to the engine's immutable artifact contract. */
export class ChangeSetArtifacts implements WorkflowArtifactSource {
    constructor(private readonly documents=new ChangeSetStore()){}
    async read(project:string,path:string){
        if(typeof path!=='string'||!path.startsWith('changesets/'))throw new SafeToolError('Artifacts must be saved ChangeSets.');
        const document=await this.documents.read(project,path.slice('changesets/'.length));
        return {path:document.path,digest:document.planDigest,scope:document.scope};
    }
}

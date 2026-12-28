import { repositoryWorkspace } from './repository-registration';
import { createHash } from 'crypto';
import { readFile } from 'fs/promises';
import { resolve } from 'path';
import { ToolContext } from '../core/contracts';
import { git, gitRoot } from './git-tools';
import { sourceIdentity } from './git-snapshot';
import { SafeToolError } from './file-tools';
import { Task } from '../../../common/task-service';
export interface ContextSourceVersion { fingerprint:string; branch:string; baseBranch?:string; canonical:boolean; }
export interface ContextSourceObserver { capture(task:Task,context:ToolContext,repositories?:readonly string[]):Promise<Record<string,ContextSourceVersion>>; }
/** Deployment state is deliberately absent: architecture describes versioned source code. */
export class GitContextSourceObserver implements ContextSourceObserver {
    async capture(task:Task,context:ToolContext,repositories?:readonly string[]){
        const workspace=JSON.parse(await readFile(resolve(task.projectPath,'project.theia-workspace'),'utf8'));const result:Record<string,ContextSourceVersion>={};
        if (repositories?.some(id => !(workspace.governedRepositories || []).some((entry:{id:string;connectionId?:string}) => entry.id === id))) throw new SafeToolError('Repository is not connected.');
        for(const entry of (workspace.governedRepositories||[]).filter((entry:{id:string;connectionId?:string})=>!repositories||repositories.includes(entry.id))){const repository=String(entry.id);const root=await gitRoot(repository,context);let branch:string;try{branch=(await git(root,['symbolic-ref','--short','HEAD'],context)).trim();}catch{context.signal.throwIfAborted();branch=(await git(root,['rev-parse','--abbrev-ref','HEAD'],context)).trim();}let baseBranch:string|undefined;
            try{baseBranch=(await git(root,['symbolic-ref','--short','refs/remotes/origin/HEAD'],context)).trim().replace(/^origin\//,'');}catch{context.signal.throwIfAborted();}
            if(!baseBranch){const choices:string[]=[];for(const candidate of ['main','master'])try{await git(root,['show-ref','--verify',`refs/heads/${candidate}`],context);choices.push(candidate);}catch{context.signal.throwIfAborted();}if(choices.length===1)baseBranch=choices[0];}
            const fingerprint = await sourceIdentity(repository,context,{includeRevision:false});
            result[repository]={fingerprint:entry.connectionId?createHash('sha256').update(fingerprint).update(entry.connectionId).digest('hex'):fingerprint,branch,baseBranch,canonical:!(await repositoryWorkspace(repository,context)).isolated&&!!baseBranch&&branch===baseBranch};
        }return result;
    }
}

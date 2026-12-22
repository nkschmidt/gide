'use strict';
const {spawnSync}=require('node:child_process');
const runs=JSON.parse(process.env.REUSE_RUNS || '[]');
if(!Array.isArray(runs)||runs.some(id=>!Number.isSafeInteger(id)||id<=0))throw Error('Invalid run IDs.');
const repository=process.env.GITHUB_REPOSITORY;
if(runs.length&&!/^[\w.-]+\/[\w.-]+$/.test(repository || ''))throw Error('Missing GitHub repository.');
function gh(args,capture=false){
 const result=spawnSync('gh',args,{encoding:'utf8',stdio:capture?['ignore','pipe','inherit']:'inherit'});
 if(result.error)throw result.error;
 if(result.status!==0)throw Error(`GitHub artifact command failed (${result.status}).`);
 return result.stdout;
}
for(const run of runs){
 const names=gh(['api',`repos/${repository}/actions/runs/${run}/artifacts`,'--paginate','--jq','.artifacts[] | select(.name | startswith("release-")) | .name'],true).trim().split(/\r?\n/).filter(Boolean);
 if(!names.length)throw Error(`Run ${run} has no release artifacts.`);
 // An explicit single name extracts directly into the destination. A wildcard
 // instead creates artifact-name subdirectories, even for one matching artifact.
 for(const name of names)gh(['run','download',String(run),'--repo',repository,'--name',name,'--dir','release-assets']);
}

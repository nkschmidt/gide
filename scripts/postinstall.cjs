'use strict';
// Invoke JavaScript entry points directly: npm/Yarn command shims can resolve
// relative executable paths incorrectly on Windows during a lifecycle script.
const path=require('node:path');const {spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');const patchPackage=require.resolve('patch-package');
const upstream=path.relative(root,path.join(path.dirname(require.resolve('@theia/cli/package.json')),'patches'));
for(const directory of [upstream,'patches']){
 const result=spawnSync(process.execPath,[patchPackage,'--patch-dir',directory,'--error-on-fail'],{cwd:root,stdio:'inherit'});
 if(result.error)throw result.error;if(result.status!==0)process.exit(result.status||1);
}

'use strict';
// Only generated build output is removed. Projects, IDE state, model caches,
// dependencies and exported installers are deliberately outside this list.
const fs=require('node:fs/promises'),path=require('node:path');
const root=path.resolve(__dirname,'..');
(async()=>{for(const directory of ['theia-extensions/product','applications/browser','applications/electron']){for(const name of ['lib','dist','src-gen','tsconfig.tsbuildinfo'])await fs.rm(path.join(root,directory,name),{recursive:true,force:true});for(const name of await fs.readdir(path.join(root,directory)))if(/^gen-esbuild\..*\.mjs$/.test(name))await fs.rm(path.join(root,directory,name));}await fs.rm(path.join(root,'tsconfig.tsbuildinfo'),{force:true});})().catch(error=>{console.error(error);process.exitCode=1;});

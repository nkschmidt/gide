'use strict';
const fs=require('node:fs/promises');const path=require('node:path');const {spawnSync}=require('node:child_process');const {createHash}=require('node:crypto');
const revision='080bbbe85230f624f0b52127f1ae1218247989f9';
const root=path.resolve(__dirname,'../..');const cache=path.join(root,'.toolchain/speech-source');
const source=path.join(cache,`whisper.cpp-${revision}`);const output=path.join(root,`packaging/speech/runtime/${process.platform}-${process.arch}`);
function command(program,args,cwd=root){const result=spawnSync(program,args,{cwd,stdio:'inherit'});if(result.error)throw result.error;if(result.status!==0)throw Error(`${program} failed (${result.status}).`);}
async function buildNativeSpeech(){
 await fs.mkdir(cache,{recursive:true});const archive=path.join(cache,'source.tar.gz');let data;
 try{data=await fs.readFile(archive);}catch{const response=await fetch(`https://codeload.github.com/ggml-org/whisper.cpp/tar.gz/${revision}`);if(!response.ok)throw Error('Could not download the speech engine source.');data=Buffer.from(await response.arrayBuffer());await fs.writeFile(archive,data);}
 if(createHash('sha256').update(data).digest('hex')!=='cb27b23a357642bcd7189ad24d9c8b770ba49f7a49216b899798d52c02f8beaf')throw Error('Speech engine source integrity check failed.');
 try{await fs.stat(path.join(source,'CMakeLists.txt'));}catch{command('cmake',['-E','tar','xzf',archive],cache);}
 const build=path.join(cache,`build-${process.platform}-${process.arch}`);
 command('cmake',['-S',path.join(__dirname,'native'),'-B',build,`-DSPEECH_SOURCE=${source}`,'-DCMAKE_BUILD_TYPE=Release',...(process.platform==='darwin'?['-DCMAKE_OSX_DEPLOYMENT_TARGET=13.5']:[])]);
 command('cmake',['--build',build,'--config','Release','--target','gide-speech','--parallel','4']);
 await fs.mkdir(output,{recursive:true});command('cmake',['--install',build,'--config','Release','--prefix',output,'--component','SpeechRuntime']);
 const license=await fs.readFile(path.join(source,'LICENSE'),'utf8');
 await fs.writeFile(path.join(output,'LICENSE.whisper.cpp.txt'),license);
 await fs.writeFile(path.join(output,'LICENSE.nlohmann-json.txt'),license.replace('Copyright (c) 2023-2026 The ggml authors','Copyright (c) 2013-2022 Niels Lohmann'));
 return output;
}
module.exports={buildNativeSpeech,output};if(require.main===module)buildNativeSpeech().catch(e=>{console.error(e);process.exitCode=1;});

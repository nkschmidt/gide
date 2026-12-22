'use strict';
const fs=require('node:fs/promises');const sync=require('node:fs');const path=require('node:path');const {spawnSync}=require('node:child_process');const {createHash}=require('node:crypto');
const root=path.resolve(__dirname,'../..');const app=path.join(root,'applications/electron');const out=path.join(root,'release-assets');
const version=require(path.join(app,'package.json')).version;
function execute(program,args,cwd=root,env={}){const result=spawnSync(program,args,{cwd,stdio:'inherit',env:{...process.env,...env}});if(result.error)throw result.error;if(result.status!==0)throw Error(`${program} exited ${result.status}`);}
async function hash(file){const digest=createHash('sha256');for await(const chunk of sync.createReadStream(file))digest.update(chunk);return digest.digest('hex');}
async function checksums(directory){const names=(await fs.readdir(directory)).filter(x=>x!=='SHA256SUMS').sort();const lines=[];for(const name of names)if((await fs.stat(path.join(directory,name))).isFile())lines.push(`${await hash(path.join(directory,name))}  ${name}`);await fs.writeFile(path.join(directory,'SHA256SUMS'),lines.join('\n')+'\n');}
async function packageApp(){
 const flags=process.platform==='darwin'?['--mac','dmg','zip',`--${process.arch}`]:process.platform==='linux'?['--linux','AppImage','--x64']:['--win','nsis','--x64'];
 const license=path.join(root,'.release-node-LICENSE');
 const response=await fetch(`https://raw.githubusercontent.com/nodejs/node/${process.version}/LICENSE`);if(!response.ok)throw Error('Could not obtain the matching Node license.');await fs.writeFile(license,await response.text());
 execute(process.execPath,[require.resolve('electron-builder/cli.js'),...flags,'--publish','never'],app,{GIDE_NODE_LICENSE:license,CSC_IDENTITY_AUTO_DISCOVERY:'false'});
}
function executable(){
 const base=path.join(app,'dist');
 if(process.platform==='darwin')return path.join(base,process.arch==='arm64'?'mac-arm64':'mac','Governed IDE.app/Contents/MacOS/Governed IDE');
 if(process.platform==='linux')return path.join(base,'linux-unpacked/governed-ide');
 return path.join(base,'win-unpacked/Governed IDE.exe');
}
async function verify(){
 const binary=executable();await fs.access(binary);
 execute(process.execPath,['packaging/smoke-headless.cjs',binary]);
 if(process.platform==='linux')execute('xvfb-run',['-a',process.execPath,'packaging/smoke-desktop.cjs',binary]);
 else execute(process.execPath,['packaging/smoke-desktop.cjs',binary]);
 // The helper must be shipped outside app.asar and start with no model/network/GUI dependency.
 const resources=process.platform==='darwin'?path.resolve(binary,'../../Resources'):path.join(path.dirname(binary),'resources');
 const helper=path.join(resources,'runtime/speech',process.platform==='win32'?'gide-speech.exe':'gide-speech');
 await fs.access(helper);const probe=spawnSync(helper,[],{encoding:'utf8'});if(probe.error||probe.status!==2)throw Error('Packaged native speech helper is not executable.');
}
async function collect(){
 await fs.mkdir(out,{recursive:true});const platform=process.platform==='darwin'?'macos':process.platform==='win32'?'windows':'linux';
 const extensions=process.platform==='darwin'?['.dmg','.zip']:process.platform==='win32'?['.exe']:['.AppImage'];
 const names=(await fs.readdir(path.join(app,'dist'))).filter(name=>name.includes(`-${version}-`)&&extensions.some(ext=>name.endsWith(ext)));
 for(const ext of extensions){const matches=names.filter(name=>name.endsWith(ext));if(matches.length!==1)throw Error(`Expected one ${ext} installer, got ${matches.length}. Clean dist before packaging.`);await fs.copyFile(path.join(app,'dist',matches[0]),path.join(out,`GIDE-${version}-${platform}-${process.arch}${ext}`));}
 const commit=spawnSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).stdout.trim();
 await fs.writeFile(path.join(out,`BUILD-INFO-${platform}-${process.arch}.txt`),`GIDE ${version}\nCommit: ${commit}\nBuild host: ${process.platform}/${process.arch}\nNode: ${process.version}\nChecks: full product tests; launcher tests; packaged headless startup/HTTP/shutdown; packaged desktop frontend/backend startup; native speech helper executable.\nModel weights and user data are not bundled.\n`);
 if(process.platform==='linux'){
  const bundle=path.join(root,'.release-nixos');await fs.rm(bundle,{recursive:true,force:true});await fs.mkdir(bundle,{recursive:true});
  for(const name of ['flake.nix','flake.lock','default.nix','run.sh','README.md'])await fs.copyFile(path.join(root,'packaging/nixos',name),path.join(bundle,name));
  await fs.copyFile(path.join(out,`GIDE-${version}-linux-${process.arch}.AppImage`),path.join(bundle,'Governed-IDE-x86_64.AppImage'));await fs.copyFile(path.join(root,'LICENSE'),path.join(bundle,'LICENSE'));
  await fs.writeFile(path.join(bundle,'BUILD-INFO.txt'),`GIDE ${version}, commit ${commit}\nLinux x86_64 desktop and headless package checks passed.\nPinned Nix wrapper included. This CI job does not boot a NixOS graphical desktop or verify its credential service.\n`);
  await fs.chmod(path.join(bundle,'run.sh'),0o755);await checksums(bundle);
  execute('tar',['-czf',path.join(out,`GIDE-${version}-nixos-x86_64.tar.gz`),'-C',bundle,'.']);
 }
}
(async()=>{const action=process.argv[2];if(action==='package')await packageApp();else if(action==='verify')await verify();else if(action==='collect')await collect();else if(action==='checksums')await checksums(out);else if(action==='complete'){for(const name of [`GIDE-${version}-macos-arm64.dmg`,`GIDE-${version}-macos-arm64.zip`,`GIDE-${version}-macos-x64.dmg`,`GIDE-${version}-macos-x64.zip`,`GIDE-${version}-linux-x64.AppImage`,`GIDE-${version}-windows-x64.exe`,`GIDE-${version}-nixos-x86_64.tar.gz`])await fs.access(path.join(out,name));await checksums(out);}else throw Error('Choose package, verify, collect or checksums.');})().catch(error=>{console.error(error);process.exitCode=1;});

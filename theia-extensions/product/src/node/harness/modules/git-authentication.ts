import { createHash } from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { currentEnvironment } from '../core/execution-context';
import { KnownSecretMasker } from '../core/output-protection';
import { SafeToolError } from '../core/tool-errors';
import { nativeExecutable } from './native-process';

export interface GitAuthenticationContext {
    readonly revision:string;
    environment():NodeJS.ProcessEnv;
    redact(output:string):string;
}
export interface GitAuthenticationSource { resolve(directory:string,signal:AbortSignal,mode?:'host'|'none'):Promise<GitAuthenticationContext>; }
export interface GitHostSetting { key:string; value:string; }
export interface GitHostConfiguration { read(directory:string,scope:'system'|'global'|'local',signal:AbortSignal):Promise<readonly GitHostSetting[]>; }
const exec=promisify(execFile);
const hostKeys=['PATH','HOME','USERPROFILE','HOMEDRIVE','HOMEPATH','SystemRoot','WINDIR','APPDATA','LOCALAPPDATA','PROGRAMDATA','ProgramFiles','ProgramFiles(x86)','TMPDIR','TMP','TEMP','USER','LOGNAME','LANG','XDG_CONFIG_HOME','XDG_DATA_HOME','XDG_RUNTIME_DIR','DBUS_SESSION_BUS_ADDRESS','SSH_AUTH_SOCK','SSH_AGENT_PID'];
function hostEnvironment():NodeJS.ProcessEnv {return Object.fromEntries(hostKeys.filter(key=>process.env[key]!==undefined).map(key=>[key,process.env[key]]));}
function permittedSetting(key:string):boolean {return /^user\.(name|email)$/i.test(key)||/^credential\./i.test(key)||/^http(?:\..*)?\.extraheader$/i.test(key);}
/** Import only host authentication and author identity. Repository settings contribute author identity only. */
export class HostGitConfiguration implements GitHostConfiguration {
    async read(directory:string,scope:'system'|'global'|'local',signal:AbortSignal):Promise<readonly GitHostSetting[]>{
        const executable=await nativeExecutable('git');
        const environment={...hostEnvironment(),...Object.fromEntries(['GIT_CONFIG_GLOBAL','GIT_CONFIG_SYSTEM','GIT_CONFIG_NOSYSTEM'].filter(key=>process.env[key]!==undefined).map(key=>[key,process.env[key]])),GIT_TERMINAL_PROMPT:'0',GIT_ASKPASS:'false'};
        let output:string;
        try{output=(await exec(executable.path,['config',`--${scope}`,scope==='local'?'--no-includes':'--includes','--null','--get-regexp','^(credential\\.|http\\.|user\\.(name|email)$)'],{cwd:directory,env:environment,signal,timeout:10000,maxBuffer:64000})).stdout;}
        catch(error){signal.throwIfAborted();if(String((error as {code?:unknown}).code)==='1')return[];throw new SafeToolError('Could not read the host Git authentication configuration. Check this computer’s Git installation and configuration.');}
        return output.split('\0').filter(Boolean).map(record=>{const at=record.indexOf('\n');if(at<1)throw new SafeToolError('Invalid host Git authentication configuration.');return{key:record.slice(0,at),value:record.slice(at+1)};}).filter(setting=>permittedSetting(setting.key));
    }
}
/** Host authentication is an adapter capability. Secret values never enter review or task history. */
export class HostGitAuthentication implements GitAuthenticationSource {
    constructor(private readonly configuration:GitHostConfiguration=new HostGitConfiguration()){}
    async resolve(directory:string,signal:AbortSignal,mode:'host'|'none'='host'):Promise<GitAuthenticationContext>{
        const [system, global, local] = await Promise.all((['system', 'global', 'local'] as const).map(scope => this.configuration.read(directory, scope, signal)));
        const identity = (setting: GitHostSetting) => /^user\.(name|email)$/i.test(setting.key);
        const settings = [...system, ...global, ...local.filter(identity)].filter(setting => mode === 'host' || identity(setting));
        const entries = [{ key: 'credential.helper', value: '' }, ...settings].filter(setting => permittedSetting(setting.key));
        const fixed={GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null',GIT_TERMINAL_PROMPT:'0',GIT_ASKPASS:'false',SSH_ASKPASS:'false',GCM_INTERACTIVE:'never',GIT_PAGER:'cat',PAGER:'cat',GIT_EDITOR:'false',GIT_SEQUENCE_EDITOR:'false',GIT_ALLOW_PROTOCOL:'https:ssh',GIT_ATTR_NOSYSTEM:'1',GIT_PROTOCOL_FROM_USER:'0',LC_ALL:'C'};
        const config:NodeJS.ProcessEnv={GIT_CONFIG_COUNT:String(entries.length)};entries.forEach((entry,index)=>{config[`GIT_CONFIG_KEY_${index}`]=entry.key;config[`GIT_CONFIG_VALUE_${index}`]=entry.value;});
        const host=hostEnvironment();const reserved=new Set([...Object.keys(host),...Object.keys(fixed)].map(key=>key.toUpperCase()));
        const mask=new KnownSecretMasker(entries.filter(entry=>/^http\./i.test(entry.key)).flatMap(entry=>[entry.value,entry.value.replace(/^[^:]*:\s*(?:Basic|Bearer)\s+/i,'')]).filter(Boolean));
        return {revision:createHash('sha256').update(JSON.stringify({entries,agent:host.SSH_AUTH_SOCK})).digest('hex'),redact:output=>mask.mask(output),environment:()=>{
            const variables=Object.fromEntries(Object.entries(currentEnvironment()?.variables||{}).filter(([key])=>!reserved.has(key.toUpperCase())&&!/^(GIT_|SSH_|GCM_)/i.test(key)));
            return {...host,...variables,...fixed,...config};
        }};
    }
}
export const hostGitAuthentication:GitAuthenticationSource=new HostGitAuthentication();

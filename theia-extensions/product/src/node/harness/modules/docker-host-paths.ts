import { repositoryHostPath } from './repository-host-path';
import { SafeToolError } from './file-tools';
/** Host-file operands are independent of policy flags. Docker daemon resources are not a host sandbox. */
export async function validateDockerHostPaths(root: string, argv: string[]): Promise<void> {
    const check = (value: string) => repositoryHostPath(root, value);
    const files = new Set(['--file','-f','--env-file','--label-file','--cidfile','--iidfile','--metadata-file','--output','-o','--input','-i']);
    const option = (raw: string): [string, string | undefined] => raw.includes('=') ? [raw.slice(0, raw.indexOf('=')), raw.slice(raw.indexOf('=') + 1)] : [raw, undefined];
    const fields = (value: string): Record<string,string> => Object.fromEntries(value.split(',').map(part => { const at = part.indexOf('='); return at < 0 ? [part, ''] : [part.slice(0, at), part.slice(at + 1)]; }));
    // Compose/plugins can recursively load arbitrary host configuration. They need a separately reviewed custom tool.
    if (['compose','plugin','buildx'].includes(argv[0]) || argv.some(value => /^--privileged(?:=|$)/.test(value)) || argv.some(value => /^--(?:device|device-cgroup-rule)(?:=|$)/.test(value) || /^--(?:pid|ipc|userns)=host$/.test(value))) throw new SafeToolError('This Docker mode exposes host resources beyond the repository boundary. Use a separately reviewed custom tool.');
    const building = argv[0] === 'build' || argv[0] === 'image' && argv[1] === 'build';
    if (building) {
        const context = argv[argv.length - 1]; if (context.startsWith('-') || /^(?:[a-z]+:\/\/|git@)/i.test(context)) throw new SafeToolError('Build from a local directory inside the registered repository.');
        await check(context);
    }
    for (let index = 1; index < argv.length; index++) {
        let [key, value] = option(argv[index]);
        if (/^-[^-]*v/.test(key) && key !== '-v') throw new SafeToolError('Use the explicit --volume option so its host path can be reviewed.');
        if (/^-[foi].+/.test(key)) { value = key.slice(2); key = key.slice(0, 2); }
        if (['--pid','--ipc','--userns'].includes(key) && (value ?? argv[index + 1]) === 'host' || key === '--volumes-from') throw new SafeToolError('Host namespaces and inherited mounts are unavailable in the bounded Docker tool.');
        // -f means follow/force in non-build commands, not a Dockerfile path.
        if ((key === '-f' || key === '--file') && !building) continue;
        const pathOption = files.has(key) || ['--volume','-v','--mount','--secret','--ssh','--build-context','--cache-from','--cache-to'].includes(key);
        if (!pathOption) continue;
        // -i is interactive for container run/exec, a file only for image load.
        if (key === '-i' && !argv.includes('load')) continue;
        value ??= argv[++index]; if (!value) throw new SafeToolError('A Docker host-path option requires a value.');
        if (key === '--volume' || key === '-v') {
            const source = /^([a-z]:[\\/][^:]*|[^:]+):/i.exec(value)?.[1];
            if (source && (source.includes('/') || source.includes('\\') || source.startsWith('.'))) await check(source);
        } else if (['--mount','--secret','--cache-from','--cache-to','--output','-o'].includes(key) && value.includes('=')) {
            const data = fields(value);
            if (key === '--mount' && (data.type || 'volume') !== 'bind') continue;
            if ((key === '--cache-from' || key === '--cache-to') && data.type !== 'local') continue;
            for (const field of ['src','source','dest','destination']) if (data[field] && data[field] !== '-' && (key !== '--mount' || field === 'src' || field === 'source')) await check(data[field]);
        } else if (key === '--build-context') { const at = value.indexOf('='); if (at < 1) throw new SafeToolError('Use a named local build context.'); await check(value.slice(at + 1)); }
        else if (key === '--ssh') { const at = value.indexOf('='); if (at < 0) throw new SafeToolError('Default host SSH agents are not repository files.'); for (const path of value.slice(at + 1).split(',')) await check(path); }
        else if (value !== '-' || !['--output','-o'].includes(key)) await check(value);
    }
    const subcommand = ['image','container','config','secret'].includes(argv[0]) ? argv[1] : argv[0];
    if (subcommand === 'import') throw new SafeToolError('Image import may read arbitrary host inputs. Use an explicitly reviewed custom tool.');
    if (['config','secret'].includes(argv[0]) && argv[1] === 'create') await check(argv[argv.length - 1]);
    if (argv[0] === 'cp' || argv[0] === 'container' && argv[1] === 'cp') {
        for (const operand of argv.slice(-2)) if (!/^[^/\\:]+:/.test(operand) || /^[a-z]:[\\/]/i.test(operand)) await check(operand);
    }
}

import { composeCommand, composeOptions } from './docker-compose-command';
import { analyzeCommand, CommandAnalysis, CommandOption, CommandProfile, hasOption, OperationAnalysis, parseArguments } from '../core/command-analysis';

const readGit = ['status', 'log', 'show', 'diff', 'rev-parse', 'rev-list', 'ls-files', 'ls-tree', 'show-ref', 'describe', 'shortlog'];
const gitOptions: CommandOption[] = [
    { name: '--quiet', aliases: ['-q'] },
    { name: '--output', value: true, effects: ['write'] },
    ...['--format', '--pretty', '--date', '--encoding', '--since', '--until', '--author', '--committer', '--grep', '--skip', '--diff-filter', '--order-file', '--pathspec-from-file'].map(name => ({ name, value: true })),
    { name: '--max-count', aliases: ['-n'], value: true }, { name: '--message', aliases: ['-m'], value: true },
    { name: '--force', aliases: ['-f'], effects: ['delete'] }, { name: '--force-with-lease', effects: ['delete'] },
    { name: '--delete', aliases: ['-d', '-D'], effects: ['delete'] }, { name: '--discard-changes', effects: ['delete'] },
    { name: '--force-create', aliases: ['-B'], value: true, effects: ['delete'] }, { name: '--hard', effects: ['delete'] }
];
const gitReadOptions: CommandOption[] = [
    ...gitOptions.filter(option => !option.effects?.includes('delete') && !['--message', '--pathspec-from-file', '--format', '--pretty'].includes(option.name)),
    { name: '--format', value: 'optional' }, { name: '--pretty', value: 'optional' },
    ...['--short', '--porcelain', '--branch', '--untracked-files', '--ignored', '--ahead-behind', '--renames', '--no-renames', '--oneline', '--decorate', '--no-decorate', '--graph', '--all', '--branches', '--tags', '--remotes', '--first-parent', '--no-merges', '--merges', '--reverse', '--abbrev-commit', '--no-abbrev-commit', '--stat', '--numstat', '--shortstat', '--name-only', '--name-status', '--summary', '--check', '--patch', '--no-patch', '--raw', '--binary', '--cached', '--staged', '--exit-code', '--quiet', '--no-color', '--color', '--no-ext-diff', '--no-textconv', '--no-prefix', '--full-index', '--full-name', '--relative', '--find-renames', '--find-copies', '--diff-algorithm', '--minimal', '--patience', '--histogram', '--ignore-space-at-eol', '--ignore-all-space', '--ignore-space-change', '--ignore-blank-lines', '--text', '--word-diff', '--compact-summary', '--verify', '--symbolic', '--symbolic-full-name', '--abbrev-ref', '--show-toplevel', '--show-prefix', '--show-cdup', '--git-dir', '--is-inside-work-tree', '--is-bare-repository', '--is-shallow-repository', '--local-env-vars', '--count', '--left-right', '--cherry-pick', '--objects', '--cached', '--others', '--exclude-standard', '--error-unmatch', '--stage', '--deleted', '--modified', '--no-empty-directory', '--recurse-submodules', '--long', '--contains', '--always', '--dirty'].map(name => ({ name, value: ['--porcelain', '--untracked-files', '--ignored', '--decorate', '--color', '--relative', '--find-renames', '--find-copies', '--word-diff', '--dirty'].includes(name) ? 'optional' as const : false })),
    ...['-p', '-s', '-u', '-U', '-W', '-w', '-b', '-B', '-D', '-M', '-C', '-R', '-z', '-a', '-r', '-t', '-l', '-v', '-d', '-f', '-1'].map(name => ({ name, value: ['-U', '-B', '-M', '-C'].includes(name) ? 'optional' as const : false }))
];
/** Option meanings belong to each command; the shared parser only handles argv syntax. */
const gitGrepOptions: CommandOption[] = [
    ...[
        ['--ignore-case', '-i'], ['--invert-match', '-v'], ['--word-regexp', '-w'],
        ['--text', '-a'], ['--recursive', '-r'], ['--extended-regexp', '-E'],
        ['--basic-regexp', '-G'], ['--fixed-strings', '-F'], ['--perl-regexp', '-P'],
        ['--line-number', '-n'], ['--files-with-matches', '-l'], ['--files-without-match', '-L'],
        ['--null', '-z'], ['--only-matching', '-o'], ['--count', '-c'], ['--quiet', '-q'],
        ['--show-function', '-p'], ['--function-context', '-W']
    ].map(([name, alias]) => ({ name, aliases: [alias] })),
    ...['-I', '-h', '-H', '--cached', '--no-index', '--index', '--untracked', '--no-untracked',
        '--exclude-standard', '--no-exclude-standard', '--column', '--full-name', '--name-only',
        '--no-color', '--break', '--heading', '--and', '--or', '--not', '--all-match',
        '--no-textconv', '--no-recurse-submodules'].map(name => ({ name })),
    ...[['--context', '-C'], ['--before-context', '-B'], ['--after-context', '-A'],
        ['--max-count', '-m']].map(([name, alias]) => ({ name, aliases: [alias], value: true })),
    ...['--max-depth', '--threads', '-e', '-f'].map(name => ({ name, value: true })),
    { name: '--color', value: 'optional' },
    { name: '--open-files-in-pager', aliases: ['-O'], value: 'optional', effects: ['execute'] }
];
// Compose declarations without shadowing a command's own aliases.
function optionsForGit(command: string, base: readonly CommandOption[]): CommandOption[] {
    const handlers: CommandOption[] = [
        ...(['merge', 'rebase', 'pull'].includes(command) ? [{ name: '--strategy', aliases: ['-s'], value: true, effects: ['execute'] as const }] : []),
        ...(command === 'rebase' ? [{ name: '--exec', aliases: ['-x'], value: true, effects: ['execute'] as const },
            { name: '--interactive', aliases: ['-i'], effects: ['execute'] as const }, { name: '--edit-todo', effects: ['execute'] as const }] : []),
        ...(['commit', 'merge', 'rebase', 'pull', 'tag'].includes(command) ? [{ name: '--gpg-sign', aliases: ['-S'], value: 'optional' as const, effects: ['execute'] as const }] : []),
        ...(command === 'tag' ? [{ name: '--sign', aliases: ['-s'], effects: ['execute'] as const },
            { name: '--verify', aliases: ['-v'], effects: ['execute'] as const },
            { name: '--local-user', aliases: ['-u'], value: true, effects: ['execute'] as const }] : [])
    ];
    return [...handlers, ...base];
}
const gitRefListOptions: CommandOption[] = [
    { name: '--list', aliases: ['-l'] }, { name: '--all', aliases: ['-a'] },
    { name: '--remotes', aliases: ['-r'] }, { name: '--verbose', aliases: ['-v'] },
    { name: '--show-current' }, { name: '--ignore-case', aliases: ['-i'] },
    ...['--sort', '--format', '--points-at', '--contains', '--no-contains', '--merged', '--no-merged'].map(name => ({ name, value: true })),
    ...['--color', '--column', '--abbrev'].map(name => ({ name, value: 'optional' as const }))
];
const gitTagListOptions: CommandOption[] = [
    ...gitRefListOptions.filter(option => !['--all', '--remotes', '--verbose', '--show-current'].includes(option.name)),
    { name: '-n', value: 'optional' }
];
function gitReadSyntax(command: string): CommandOption[] {
    const overrides: Record<string, CommandOption[]> = {
        'rev-parse': [{ name: '--short', value: 'optional' }],
        status: [{ name: '--untracked-files', aliases: ['-u'], value: 'optional' }],
        log: [{ name: '-m' }], show: [{ name: '-m' }],
        'ls-files': [{ name: '--cached', aliases: ['-c'] }, { name: '--others', aliases: ['-o'] }, { name: '--modified', aliases: ['-m'] }]
    };
    return [...(overrides[command] || []), ...gitReadOptions];
}
const gitRemoteReadOptions: CommandOption[] = [
    { name: '--heads', aliases: ['-h'] }, { name: '--branches' }, { name: '--tags', aliases: ['-t'] },
    { name: '--quiet', aliases: ['-q'] },
    ...['--refs','--exit-code','--symref','--get-url'].map(name => ({ name })),
    { name: '--sort', value: true }
];
function gitSyncOptions(command: string): CommandOption[] {
    return optionsForGit(command, [
        ...gitOptions,
        ...['--ff-only','--ff','--no-ff','--no-rebase','--all','--tags','--no-tags','--no-recurse-submodules'].map(name => ({ name })),
        ...['--prune','--prune-tags'].map(name => ({ name, effects: ['delete'] as const })),
        { name: '--rebase', value: 'optional' }, { name: '--depth', value: true }, { name: '--deepen', value: true }
    ]);
}
const gitProfile: CommandProfile = {
    id: 'git', fallback: { category: 'local', effects: ['unknown'] }, rules: [
        { command: ['branch'], category: 'read', effects: ['read'], options: gitRefListOptions, when: parsed => !parsed.errors.length && parsed.options.every(option => option.known) && (!parsed.operands.length || hasOption(parsed, '--list')) },
        { command: ['tag'], category: 'read', effects: ['read'], options: gitTagListOptions, when: parsed => !parsed.errors.length && parsed.options.every(option => option.known) && (!parsed.operands.length || hasOption(parsed, '--list')) },
        { command: ['grep'], category: 'read', effects: ['read'], options: gitGrepOptions, numericOptions: '--context', abbreviations: true, unknownOptions: 'policy' },
        ...[['stash', 'list'], ['stash', 'show']].map(command => ({ command, category: 'read', effects: ['read'] as const, options: gitReadOptions, numericOptions: true, unknownOptions: 'policy' as const })),
        ...['add', 'rm', 'mv', 'commit', 'switch', 'checkout', 'rebase', 'merge', 'reset', 'branch', 'tag', 'apply', 'revert', 'cherry-pick', 'stash'].map(command => ({ command: [command], category: 'local', effects: ['write'] as const, options: optionsForGit(command, gitOptions), unknownOptions: 'policy' as const })),
        ...readGit.map(command => ({ command: [command], category: 'read', effects: ['read'] as const, options: gitReadSyntax(command), numericOptions: true, abbreviations: true, unknownOptions: 'policy' as const })),
        { command: ['ls-remote'], category: 'remote-read', effects: ['read','network'], options: gitRemoteReadOptions, unknownOptions: 'policy' },
        { command: ['fetch'], category: 'destructive', effects: ['network','write','delete'], when: parsed => parsed.operands.slice(1).some(ref => ref.startsWith('+') || ref.includes(':')), options: gitSyncOptions('fetch'), unknownOptions: 'policy' },
        { command: ['fetch'], category: 'fetch', effects: ['network','write'], options: gitSyncOptions('fetch'), unknownOptions: 'policy' },
        { command: ['pull'], category: 'integrate', effects: ['network','write'], options: gitSyncOptions('pull'), unknownOptions: 'policy' },
        { command: ['push'], category: 'publish', effects: ['network', 'publish'], options: gitOptions, unknownOptions: 'policy' },
        ...['clean', 'restore'].map(command => ({ command: [command], category: 'destructive', effects: ['write', 'delete'] as const, options: gitOptions, unknownOptions: 'policy' as const }))
    ]
};
export function parseGitCommand(argv: readonly string[]): CommandAnalysis { return analyzeCommand(gitProfile, argv); }
export function analyzeGitCommand(argv: readonly string[]): OperationAnalysis {
    const analysis = parseGitCommand(argv);
    const flags = analysis.unrecognizedFlags?.length ? { unrecognizedFlags: analysis.unrecognizedFlags } : {};
    if (analysis.category !== 'read' && analysis.effects.includes('delete')) return { ...flags, category: 'destructive', effects: [...new Set([...analysis.effects, 'write' as const])] };
    if (analysis.category === 'read' && (analysis.effects.includes('write') || analysis.effects.includes('execute'))) return { ...flags, category: 'local', effects: analysis.effects };
    // Classify destructive flags on mutating commands, including short option clusters.
    if (analysis.category !== 'read' && hasOption(analysis.parsed, '--force', '--force-with-lease', '--delete', '--discard-changes', '--force-create', '--hard')) return { ...flags, category: 'destructive', effects: ['write', 'delete'] };
    return { ...flags, category: analysis.category, effects: analysis.effects };
}

const dockerRunOptions: CommandOption[] = [
    ...['--name', '--env', '--env-file', '--mount', '--volume', '--publish', '--entrypoint', '--user', '--workdir', '--hostname', '--cpu-shares', '--network', '--memory', '--cpus', '--restart', '--device', '--cap-add', '--cap-drop', '--security-opt'].map(name => ({ name, aliases: ({ '--env': ['-e'], '--volume': ['-v'], '--publish': ['-p'], '--user': ['-u'], '--workdir': ['-w'], '--hostname': ['-h'], '--cpu-shares': ['-c'], '--memory': ['-m'] } as Record<string, string[]>)[name], value: true })),
    ...['--rm', '--interactive', '--tty', '--detach', '--init', '--privileged', '--read-only', '--publish-all'].map(name => ({ name, aliases: ({ '--interactive': ['-i'], '--tty': ['-t'], '--detach': ['-d'], '--publish-all': ['-P'] } as Record<string, string[]>)[name] }))
];
const dockerRules: CommandProfile['rules'][number][] = [];
const addDocker = (command: string[], category: string, effects: OperationAnalysis['effects'], options?: CommandOption[]) => dockerRules.push({ command, category, effects, options, unknownOptions: 'policy' });
for (const command of ['version', 'info', 'ps', 'images', 'inspect', 'logs', 'port', 'top', 'history', 'stats']) addDocker([command], 'read', ['read']);
for (const root of ['container', 'image', 'volume', 'network']) for (const command of ['ls', 'list', 'inspect']) addDocker([root, command], 'read', ['read']);
for (const command of ['logs', 'port', 'top', 'stats']) addDocker(['container', command], 'read', ['read']);
addDocker(['image', 'history'], 'read', ['read']); addDocker(['system', 'df'], 'read', ['read']);
for (const command of ['run', 'create', 'start', 'stop', 'restart', 'kill', 'pause', 'unpause']) for (const path of [[command], ['container', command]]) addDocker(path, 'run', ['execute', 'write', 'network']);
for (const path of [['exec'], ['container', 'exec']]) addDocker(path, 'exec', ['execute', 'write', 'network']);
for (const path of [['push'], ['image', 'push'], ['manifest', 'push']]) addDocker(path, 'push', ['network', 'publish']);
for (const path of [['rm'], ['rmi'], ...['container', 'image', 'volume', 'network', 'builder', 'system', 'manifest'].flatMap(root => ['rm', 'remove', 'prune'].map(command => [root, command]))]) addDocker(path, 'remove', ['delete', 'write']);
const buildOptions: CommandOption[] = [
    { name: '--builder', value: true, effects: ['unknown'] }, { name: '--output', aliases: ['-o'], value: true, effects: ['publish'] },
    { name: '--quiet', aliases: ['-q'] },
    { name: '--cache-to', value: true, effects: ['publish'] }, { name: '--push', effects: ['publish'] },
    ...['--tag', '--file', '--build-arg', '--label', '--target', '--platform', '--progress', '--secret', '--ssh', '--cache-from', '--network', '--add-host'].map(name => ({ name, aliases: name === '--tag' ? ['-t'] : name === '--file' ? ['-f'] : [], value: true }))
];
for (const path of [['build'], ['image', 'build']]) addDocker(path, 'build', ['execute', 'write', 'network'], buildOptions);
const dockerReadOptions: CommandOption[] = [
    ...['--format', '--filter', '--tail', '--since', '--until', '--last', '--type'].map(name => ({ name, aliases: name === '--format' ? ['-f'] : name === '--last' ? ['-n'] : [], value: true })),
    ...['--all', '--quiet', '--no-trunc', '--size', '--follow', '--timestamps', '--details', '--no-stream', '--no-resolve', '--digests', '--human', '--verbose'].map(name => ({ name, aliases: name === '--all' ? ['-a'] : name === '--quiet' ? ['-q'] : name === '--timestamps' ? ['-t'] : [] }))
];
function dockerReadSyntax(command: string): CommandOption[] {
    const alias = command === 'logs' ? '--follow' : ['ps', 'images', 'ls', 'list'].includes(command) ? '--filter' : '--format';
    return dockerReadOptions.map(option => ({ ...option, aliases: [
        ...(option.aliases || []).filter(name => name !== '-f' && !(command === 'logs' && name === '-n')),
        ...(option.name === alias ? ['-f'] : []), ...(command === 'logs' && option.name === '--tail' ? ['-n'] : [])
    ] }));
}
for (const rule of dockerRules) {
    if (rule.category === 'read') { rule.options = dockerReadSyntax(rule.command[rule.command.length - 1]); rule.unknownOptions = 'policy'; }
    if (['run', 'exec'].includes(rule.category)) { rule.options = dockerRunOptions; rule.stopAtOperand = true; }
}
/** This parses Docker-owned flags only; a container command's payload is opaque. */
export function parseDockerArguments(argv: readonly string[]) {
    if (argv[0] === 'compose') return parseArguments(argv.slice(1), { options: [...composeOptions, ...['--host', '--context', '--config', '--tlscacert', '--tlscert', '--tlskey'].map(name => ({ name, aliases: name === '--host' ? ['-H'] : [], value: true })), {name:'--tls'}, {name:'--tlsverify'}] });
    const nested = ['container', 'image', 'volume', 'network', 'system', 'builder', 'buildx', 'manifest'].includes(argv[0]);
    const command = argv[nested ? 1 : 0];
    const values: CommandOption[] = [
        ...(command === 'build' ? buildOptions : ['run', 'create', 'exec'].includes(command) ? [] : dockerReadSyntax(command)),
        ...['--host', '--context', '--config', '--tlscacert', '--tlscert', '--tlskey'].map(name => ({ name, aliases: name === '--host' ? ['-H'] : [], value: true })),
        ...dockerRunOptions,
        { name: '--tls' }, { name: '--tlsverify' }
    ];
    return parseArguments(argv.slice(argv[0]?.startsWith('-') ? 0 : nested ? 2 : 1), { options: values, stopAtOperand: ['run', 'create', 'exec'].includes(command) });
}
const dockerProfile: CommandProfile = { id: 'docker', rules: dockerRules, fallback: { category: 'manage', effects: ['unknown'] } };
export function analyzeDockerCommand(argv: readonly string[]): OperationAnalysis {
    const compose = composeCommand(argv); if (compose) return compose.analysis;
    const analysis = analyzeCommand(dockerProfile, argv);
    const flags = analysis.unrecognizedFlags?.length ? { unrecognizedFlags: analysis.unrecognizedFlags } : {};
    if (hasOption(analysis.parsed, '--builder')) return { ...flags, category: 'manage', effects: analysis.effects };
    if (analysis.effects.includes('publish')) return { ...flags, category: 'push', effects: analysis.effects };
    return { ...flags, category: analysis.category, effects: analysis.effects };
}

export const githubCommandProfile: CommandProfile = {
    id: 'gh', fallback: { category: 'execute', effects: ['execute', 'unknown'] }, rules: [
        ...[['auth', 'status'], ['pr', 'list'], ['pr', 'view']].map(command => ({ command, category: 'read', effects: ['read', 'network'] as const, options: ['--hostname', '--repo', '--state', '--head', '--base', '--json', '--limit'].map(name => ({ name, aliases: ({ '--repo': ['-R'], '--state': ['-s'], '--head': ['-H'], '--base': ['-B'], '--limit': ['-L'] } as Record<string, string[]>)[name], value: true })) })),
        { command: ['pr', 'create'], category: 'publish', effects: ['write', 'network', 'publish'], options: ['--repo', '--head', '--base', '--title', '--body'].map(name => ({ name, value: true })) }
    ]
};

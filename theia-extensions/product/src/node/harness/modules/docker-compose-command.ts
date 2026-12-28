import { CommandOption, OperationAnalysis, parseArguments } from '../core/command-analysis';

/** CLI syntax and effects are independent of filesystem authorization. */
export const composeOptions: CommandOption[] = [
    ...['--file', '--env-file', '--project-directory', '--project-name', '--profile', '--ansi', '--progress', '--parallel', '--format', '--hash'].map(name => ({ name, value: true, aliases: name === '--file' ? ['-f'] : name === '--project-name' ? ['-p'] : [] })),
    ...['--quiet', '--services', '--profiles', '--images', '--volumes', '--networks', '--models', '--variables', '--environment', '--no-interpolate', '--no-env-resolution', '--no-path-resolution', '--no-normalize', '--no-consistency', '--compatibility', '--dry-run'].map(name => ({ name, aliases: name === '--quiet' ? ['-q'] : [] })),
    { name: '--output', aliases: ['-o'], value: true, effects: ['write'] },
    { name: '--resolve-image-digests', effects: ['network'] },
    { name: '--lock-image-digests', effects: ['write', 'network'] }
];
export function composeCommand(argv: readonly string[]) {
    if (argv[0] !== 'compose') return undefined;
    const parsed = parseArguments(argv.slice(1), { options: composeOptions });
    const effects = [...new Set(parsed.options.flatMap(option => option.effects || []))];
    const supported = parsed.operands[0] === 'config' && !parsed.errors.length && parsed.options.every(option => option.known) && !effects.length;
    const analysis: OperationAnalysis = { category: supported ? 'read' : 'manage', effects: supported ? ['read'] : ['read', ...(effects.length ? effects : ['unknown' as const])], ...(parsed.options.some(option => !option.known) ? { unrecognizedFlags: [...new Set(parsed.options.filter(option => !option.known).map(option => option.token))] } : {}) };
    return { parsed, supported, analysis };
}

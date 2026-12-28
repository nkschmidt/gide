import { constants } from 'fs';
import { lstat, open, realpath } from 'fs/promises';
import { dirname, relative, resolve } from 'path';
import { createHash } from 'crypto';
import { parseDocument } from 'yaml';
import { composeCommand } from './docker-compose-command';
import { repositoryHostPath } from './repository-host-path';
import { SafeToolError } from '../core/tool-errors';

const error = (message: string): never => { throw new SafeToolError(`Compose config: ${message}`); };
const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : error('Expected a YAML mapping.');
const values = (value: unknown): unknown[] => Array.isArray(value) ? value : [value];

/** Prepare a bounded local configuration graph. No Docker command runs during preparation. */
export async function prepareComposeConfig(root: string, argv: string[], environment: NodeJS.ProcessEnv, signal: AbortSignal) {
    const command = composeCommand(argv);
    if (!command?.supported) return error('Only local read-only config commands are supported here.');
    const inputs = new Map<string, string | null>();
    const record = (path: string, digest: string | null) => {
        if (inputs.size >= 128 && !inputs.has(path)) return error('Configuration graph exceeds 128 local inputs.');
        inputs.set(path, digest);
    };
    let bytes = 0;
    const path = async (value: unknown, base = root): Promise<string> => {
        if (typeof value !== 'string' || !value || value === '-' || /[\0\r\n$]/.test(value) || value.startsWith('~') || /^(?:[a-z][a-z0-9+.-]*:\/\/|git@)/i.test(value)) return error('Use literal local input paths inside the selected repository; stdin, remote and interpolated input paths are unavailable.');
        const absolute = resolve(base, value); await repositoryHostPath(root, absolute); return absolute;
    };
    const directory = async (value: unknown, base = root) => {
        const absolute = await path(value, base), canonical = await realpath(absolute), stat = await lstat(absolute);
        if (!stat.isDirectory() || stat.isSymbolicLink() || relative(absolute, canonical)) return error('Project directories must be real repository directories.');
        record(absolute, createHash('sha256').update(`${stat.dev}:${stat.ino}:${canonical}`).digest('hex')); return absolute;
    };
    const file = async (value: unknown, base = root, required = true): Promise<{ path: string; text: string } | undefined> => {
        signal.throwIfAborted(); const absolute = await path(value, base);
        if (inputs.size >= 128 && !inputs.has(absolute)) return error('Configuration graph exceeds 128 local inputs.');
        try {
            const stat = await lstat(absolute), canonical = await realpath(absolute);
            if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > 1048576 || relative(absolute, canonical)) return error('Read only regular, non-linked UTF-8 input files up to 1 MiB.');
            const handle = await open(absolute, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
            try {
                const current = await handle.stat(); if (!current.isFile() || current.nlink !== 1 || current.size > 1048576) return error('Input changed during inspection.');
                const buffer = Buffer.alloc(1048577); const read = await handle.read(buffer, 0, buffer.length, 0); const content = buffer.subarray(0, read.bytesRead);
                if (content.length > 1048576 || (bytes += content.length) > 4194304) return error('Configuration graph exceeds the 4 MiB read budget.');
                let text: string; try { text = new TextDecoder('utf-8', { fatal: true }).decode(content); } catch { return error('Input files must be UTF-8 text.'); }
                if (text.includes('\0')) return error('Binary input is unavailable.');
                record(absolute, createHash('sha256').update(content).digest('hex')); return { path: absolute, text };
            } finally { await handle.close(); }
        } catch (failure) {
            if ((failure as NodeJS.ErrnoException).code !== 'ENOENT') throw failure;
            record(absolute, null); if (required) return error(`Input not found: ${relative(root, absolute)}. Generate it inside the task repository before retrying.`); return undefined;
        }
    };
    const selected = (name: string) => command.parsed.options.filter(option => option.name === name).map(option => option.value!);
    const projectDirectories = selected('--project-directory'); if (projectDirectories.length > 1) return error('Choose one project directory.');
    const explicitDirectory = projectDirectories.length ? await directory(projectDirectories[0]) : undefined;
    let files = selected('--file');
    if (!files.length) {
        for (const candidate of ['compose.yaml', 'compose.yml', 'docker-compose.yaml', 'docker-compose.yml']) {
            const found = await file(candidate, explicitDirectory || root, false); if (found) { files = [found.path]; break; }
        }
        if (!files.length) return error('No Compose file exists in the selected repository directory. Use -f with a repository file; parent-directory discovery is disabled.');
        for (const candidate of ['compose.override.yaml', 'compose.override.yml', 'docker-compose.override.yaml', 'docker-compose.override.yml']) {
            const found = await file(candidate, explicitDirectory || root, false); if (found) { files.push(found.path); break; }
        }
    }
    const absoluteFiles: string[] = []; for (const value of files) absoluteFiles.push(await path(value));
    const project = explicitDirectory || await directory(dirname(absoluteFiles[0]));
    const environmentFiles: string[] = [];
    if (selected('--env-file').length) {
        for (const value of selected('--env-file')) environmentFiles.push((await file(value))!.path);
    } else {
        // Make normal defaults explicit; the CLI must not search parent folders or environment-routed files.
        for (const base of [...new Set([project, root])]) { const found = await file('.env', base, false); if (found) environmentFiles.push(found.path); }
    }
    const visited = new Set<string>(), active = new Set<string>();
    const envFiles = async (value: unknown, base: string) => {
        if (value === undefined || value === null) return;
        for (const entry of values(value)) {
            const mapping = typeof entry === 'string' ? undefined : object(entry);
            if (mapping && Object.keys(mapping).some(key => !['path', 'required', 'format'].includes(key))) return error('Unsupported env_file input fields.');
            await file(mapping ? mapping.path : entry, base, mapping?.required !== false);
        }
    };
    const visit = async (value: string, base: string, depth = 0): Promise<void> => {
        if (depth > 12) return error('Configuration include/extends depth exceeds 12.');
        const source = (await file(value))!, key = source.path + '\0' + base;
        if (active.has(key)) return error('Cyclic include/extends graph.');
        if (visited.has(key)) return;
        visited.add(key); active.add(key);
        let model: Record<string, unknown>;
        try { const document = parseDocument(source.text, { merge: true, uniqueKeys: true }); if (document.errors.length || document.warnings.length) return error('Invalid or unsupported YAML, including custom tags.'); model = object(document.toJS({ maxAliasCount: 50 })); }
        catch (failure) { if (failure instanceof SafeToolError) throw failure; return error('Cannot parse the bounded local YAML model.'); }
        if (model.include !== undefined) {
            if (!Array.isArray(model.include)) return error('include must be a list of local configurations.');
            for (const entry of model.include) {
                const mapping = typeof entry === 'string' ? undefined : object(entry);
                if (mapping && Object.keys(mapping).some(name => !['path', 'project_directory', 'env_file'].includes(name))) return error('Unsupported include input fields.');
                const includes: string[] = []; for (const item of values(mapping ? mapping.path : entry)) includes.push(await path(item, base));
                if (!includes.length) return error('An include needs at least one path.');
                const nested = await directory(mapping?.project_directory ?? dirname(includes[0]), base);
                if (mapping?.env_file !== undefined) {
                    // Explicit include env files are relative to the including project's directory.
                    for (const item of values(mapping.env_file)) await file(item, base);
                } else await file('.env', nested, false);
                for (const included of includes) await visit(included, nested, depth + 1);
            }
        }
        for (const section of ['services', 'jobs']) if (model[section] !== undefined) for (const service of Object.values(object(model[section]))) {
            const item = object(service); await envFiles(item.env_file, base);
            if (item.label_file !== undefined) for (const label of values(item.label_file)) await file(label, base);
            if (item.credential_spec !== undefined) { const credential = object(item.credential_spec); if (credential.file !== undefined) await file(credential.file, base); }
            if (item.extends !== undefined && typeof item.extends !== 'string') { const extension = object(item.extends); if (extension.file !== undefined) await visit(await path(extension.file, base), base, depth + 1); }
        }
        for (const section of ['configs', 'secrets']) if (model[section] !== undefined) for (const entry of Object.values(object(model[section]))) {
            const item = object(entry); if (item.file !== undefined) await file(item.file, base);
        }
        active.delete(key);
    };
    for (const value of absoluteFiles) await visit(value, project);
    const childEnvironment = { ...environment };
    const routingEnvironment = new Set(['COMPOSE_FILE', 'COMPOSE_ENV_FILES', 'COMPOSE_DISABLE_ENV_FILE', 'COMPOSE_PATH_SEPARATOR', 'DOCKER_CLI_PLUGIN_EXTRA_DIRS']);
    for (const name of Object.keys(childEnvironment)) if (routingEnvironment.has(name.toUpperCase())) delete childEnvironment[name];
    Object.assign(childEnvironment, { COMPOSE_DISABLE_ENV_FILE: '1', COMPOSE_ANSI: 'never', COMPOSE_MENU: '0' });
    const routing = new Set(['--file', '--env-file', '--project-directory']);
    const options = command.parsed.options.filter(option => !routing.has(option.name)).flatMap(option => option.value === undefined ? [option.name] : [option.name, option.value]);
    return { arguments: ['compose', '--project-directory', project, ...absoluteFiles.flatMap(value => ['--file', value]), ...environmentFiles.flatMap(value => ['--env-file', value]), 'config', ...options, ...(command.parsed.operands.length > 1 ? ['--', ...command.parsed.operands.slice(1)] : [])], environment: childEnvironment, inputs: [...inputs].sort(([a], [b]) => a.localeCompare(b)).map(([path, digest]) => ({ path, digest })) };
}

import { ToolContext } from '../core/contracts';
import { SafeToolError } from './file-tools';
import { git } from './git-tools';
import { nativeExecutable, runNative, ProcessResult } from './native-process';
import { ForgeDestination, ForgeDiagnostic, PublicationTarget, PullRequestClient, PullRequestResult } from './forge-client';
import { analyzeCommand } from '../core/command-analysis';
import { githubCommandProfile } from './command-profiles';

export interface GitRemote {
    transport: string;
    web: string;
    host: string;
    path: string;
    provider: 'github' | 'gitlab' | 'bitbucket' | 'other';
}

export function parseGitRemote(value: string, configuredProvider: string): GitRemote {
    const scp = /^git@([a-z0-9.-]+):([^\s]+)$/i.exec(value);
    let uri: URL;
    try { uri = new URL(scp ? `ssh://git@${scp[1]}/${scp[2]}` : value); }
    catch { throw new SafeToolError('The push remote must use HTTPS or SSH.'); }
    const path = uri.pathname.replace(/^\//, '').replace(/\/$/, '').replace(/\.git$/i, '');
    if (!['https:', 'ssh:'].includes(uri.protocol) || !/^[a-z0-9.-]+$/i.test(uri.hostname) || uri.password || uri.hash || uri.search ||
        !/^[a-z0-9_.-]+(?:\/[a-z0-9_.-]+)+$/i.test(path) || path.split('/').some(part => part === '.' || part === '..') ||
        (uri.protocol === 'ssh:' && uri.username !== 'git') || !/^[a-z0-9._%-]*$/i.test(uri.username) ||
        /(?:^|\/)\.{1,2}(?:\/|$)|%2e|[\\\s]/i.test(value)) throw new SafeToolError('The push remote URL is outside the supported HTTPS or SSH format.');
    const host = uri.hostname;
    const provider = host === 'github.com' ? 'github' : host === 'gitlab.com' ? 'gitlab' : host === 'bitbucket.org' ? 'bitbucket'
        : configuredProvider === 'gitlab' || configuredProvider === 'github' ? configuredProvider : 'other';
    const webHost = uri.protocol === 'https:' ? uri.host : host;
    return { transport: value, web: `https://${webHost}/${path}`, host: webHost, path, provider };
}

export function publicationPage(remote: GitRemote, target: PublicationTarget): string {
    if (remote.provider === 'github') return `${remote.web}/compare/${encodeURIComponent(target.base)}...${encodeURIComponent(target.branch)}?expand=1`;
    if (remote.provider === 'gitlab') {
        const query = new URLSearchParams({ 'merge_request[source_branch]': target.branch, 'merge_request[target_branch]': target.base });
        return `${remote.web}/-/merge_requests/new?${query}`;
    }
    if (remote.provider === 'bitbucket') {
        const query = new URLSearchParams({ source: target.branch, dest: target.base });
        return `${remote.web}/pull-requests/new?${query}`;
    }
    return remote.web;
}

const hostEnvironment = () => Object.fromEntries([
    'PATH', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'XDG_CONFIG_HOME', 'XDG_RUNTIME_DIR',
    'SystemRoot', 'WINDIR', 'TMPDIR', 'TMP', 'TEMP', 'SSH_AUTH_SOCK', 'DBUS_SESSION_BUS_ADDRESS'
].filter(key => process.env[key] !== undefined).map(key => [key, process.env[key]]));

function commandDiagnostic(stage: ForgeDiagnostic['stage'], result: ProcessResult): ForgeDiagnostic {
    // Classify known failure signatures without returning raw CLI output, account details or tokens.
    let code: ForgeDiagnostic['code'] = 'command_failed';
    let message = `GitHub CLI ${stage} did not complete successfully. Check CLI connectivity and repository permissions; do not repeat the push.`;
    if (result.state === 'timed_out') { code = 'timed_out'; message = `GitHub CLI ${stage} timed out. The remote operation may have completed; verify PR state before retrying.`; }
    else if (/HTTP 403|forbidden|resource not accessible|permission denied|insufficient.*scope/i.test(result.output)) { code = 'permission_denied'; message = 'GitHub denied repository access. Check the signed-in account permissions and token scopes.'; }
    else if (/HTTP 401|bad credentials|not logged|authentication.*(?:failed|required)|requires authentication/i.test(result.output) || stage === 'authentication') { code = 'authentication_required'; message = 'GitHub CLI could not confirm authentication for this host. Check its signed-in account and repository access.'; }
    else if (/could not resolve host|connection refused|TLS handshake|network is unreachable|dial tcp/i.test(result.output)) { code = 'connection_failed'; message = 'GitHub CLI could not connect to the host. Check network and TLS configuration.'; }
    else if (/HTTP 404|could not resolve to a repository|repository.*not found/i.test(result.output)) { code = 'repository_unavailable'; message = 'GitHub could not resolve the repository for the signed-in account. Check its address and access.'; }
    return { stage, code, message, exitCode: result.exitCode, signal: result.signal };
}

export class GitHubPullRequests implements PullRequestClient {
    readonly provider = 'github';
    async ensure(remote: ForgeDestination, target: PublicationTarget, title: string, description: string, context: ToolContext): Promise<PullRequestResult> {
        const unconfirmed = (diagnostic: ForgeDiagnostic): PullRequestResult => ({ status: 'unconfirmed', diagnostics: [diagnostic] });
        context.signal.throwIfAborted();
        let executable: { path: string };
        try { executable = await nativeExecutable('gh'); }
        catch { context.signal.throwIfAborted(); return unconfirmed({ stage: 'discovery', code: 'cli_unavailable', message: 'GitHub CLI is unavailable to the IDE process. Install it or make it available on the IDE PATH. The push is not repeated.' }); }
        const environment = { ...hostEnvironment(), GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', NO_COLOR: '1' };
        const run = async (args: string[], stage: ForgeDiagnostic['stage']): Promise<{ result?: ProcessResult; stdout: string; diagnostic?: ForgeDiagnostic }> => {
            const operation = analyzeCommand(githubCommandProfile, args);
            if (operation.effects.includes('unknown')) throw new SafeToolError('GitHub command semantics are not declared by this implementation.');
            // JSON is a protocol: parse bounded stdout only, never interleaved stderr or credential diagnostics.
            let stdout = ''; let bytes = 0;
            try {
                const result = await runNative({ program: executable.path, arguments: args, cwd: target.root, environment, timeoutMs: 30000, outputLimit: 16000, outputPurpose: 'protocol', onStdout: chunk => { bytes += chunk.length; if (bytes <= 16000) stdout += chunk.toString('utf8'); } }, context.signal);
                context.signal.throwIfAborted();
                if (result.state !== 'passed') return { stdout, diagnostic: commandDiagnostic(stage, result) };
                if (result.truncated || bytes > 16000) return { stdout: '', diagnostic: { stage, code: 'invalid_response', message: 'GitHub CLI response exceeded the protocol limit. PR state is not confirmed.' } };
                return { result, stdout };
            } catch { context.signal.throwIfAborted(); return { stdout: '', diagnostic: { stage, code: 'transport_error', message: `GitHub CLI ${stage} could not run. Check the CLI installation and connection; the push is not repeated.` } }; }
        };
        const auth = await run(['auth', 'status', '--hostname', remote.host], 'authentication');
        if (auth.diagnostic) return unconfirmed(auth.diagnostic);
        const repo = `${remote.host}/${remote.path}`;
        const validUrl = (url: unknown): url is string => typeof url === 'string' && url.startsWith(`${remote.web}/pull/`) && /^\d+$/.test(url.slice(`${remote.web}/pull/`.length));
        const lookup = async (): Promise<{ items?: { url: string; headRefOid: string }[]; diagnostic?: ForgeDiagnostic }> => {
            const listed = await run(['pr', 'list', '--repo', repo, '--state', 'open', '--head', target.branch, '--base', target.base, '--json', 'url,headRefOid', '--limit', '10'], 'lookup');
            if (listed.diagnostic) return { diagnostic: listed.diagnostic };
            try {
                const items: unknown = JSON.parse(listed.stdout);
                if (!Array.isArray(items) || items.length >= 10 || !items.every(item => item && validUrl(item.url) && typeof item.headRefOid === 'string' && /^[a-f0-9]{40,64}$/.test(item.headRefOid))) throw new Error('Invalid protocol');
                return { items };
            } catch { return { diagnostic: { stage: 'lookup', code: 'invalid_response', message: 'GitHub CLI returned invalid or incomplete PR metadata. No new PR was attempted.' } }; }
        };
        const existingResult = (items: { url: string; headRefOid: string }[], diagnostics: ForgeDiagnostic[] = []): PullRequestResult => {
            if (items.length !== 1) return { status: 'unconfirmed', diagnostics: [...diagnostics, { stage: 'lookup', code: 'ambiguous_pull_requests', message: 'Multiple PRs match this branch and base. Select the intended PR before further publication.' }] };
            const existing = items[0]; const headVerified = existing.headRefOid === target.head;
            return { status: 'existing', url: existing.url, observedHead: existing.headRefOid, headVerified, diagnostics: headVerified ? diagnostics : [...diagnostics, { stage: 'lookup', code: 'head_unconfirmed', message: 'The existing PR was found, but its API head does not yet match the published commit. Verify this PR; do not create another or repeat the push.' }] };
        };
        const listed = await lookup();
        if (listed.diagnostic) return unconfirmed(listed.diagnostic);
        if (listed.items!.length) {
            // The API can lag behind a successful push. Retry the read once; never create a duplicate.
            if (listed.items!.length === 1 && listed.items![0].headRefOid !== target.head) {
                const refreshed = await lookup();
                return existingResult(refreshed.items?.length ? refreshed.items : listed.items!, refreshed.diagnostic ? [refreshed.diagnostic] : []);
            }
            return existingResult(listed.items!);
        }
        const created = await run(['pr', 'create', '--repo', repo, '--head', target.branch, '--base', target.base, '--title', title, '--body', description], 'creation');
        const url = created.stdout.split(/\r?\n/).map(line => line.trim()).find(validUrl);
        if (created.result && url) return { status: 'created', url, headVerified: false, diagnostics: [] };
        // A timeout or nonzero exit can still follow a successful remote creation. Reconcile by reading only.
        const reconciled = await lookup();
        const diagnostics: ForgeDiagnostic[] = created.diagnostic ? [created.diagnostic] : [{ stage: 'creation', code: 'invalid_response', message: 'GitHub CLI did not return a confirmed PR URL. Creation may have occurred; inspect existing PRs before trying again.' }];
        if (reconciled.items?.length) return existingResult(reconciled.items, diagnostics);
        return { status: 'unconfirmed', diagnostics: [...diagnostics, ...(reconciled.diagnostic ? [reconciled.diagnostic] : [])] };
    }
}

export async function pushTaskBranch(remote: GitRemote, target: PublicationTarget, title: string, description: string, context: ToolContext): Promise<string | undefined> {
    const controls = ['-c', 'http.followRedirects=false', '-c', 'credential.interactive=false',
        '-c', 'core.sshCommand=ssh -o BatchMode=yes', '-c', 'push.followTags=false', '-c', 'push.recurseSubmodules=no'];
    const options = remote.provider === 'gitlab' ? [
        '-o', 'merge_request.create', '-o', `merge_request.target=${target.base}`, '-o', `merge_request.title=${title}`,
        '-o', `merge_request.description=${description.replace(/\r\n|\r|\n/g, '\\n')}`
    ] : [];
    const environment = { GIT_ALLOW_PROTOCOL: 'https:ssh', GIT_ASKPASS: 'false', SSH_ASKPASS: 'false', GCM_INTERACTIVE: 'never' };
    const output = await git(target.root, [...controls, 'push', ...options, '--', remote.transport,
        `${target.head}:refs/heads/${target.branch}`], context, { environment, timeout: 120000, includeStderr: true, authentication: true }).catch(() => {
        context.signal.throwIfAborted();
        throw new SafeToolError('Git could not confirm the push. Check the configured SSH key or HTTPS credential helper and remote branch permissions.');
    });
    if (remote.provider === 'gitlab') {
        const prefix = `${remote.web}/-/merge_requests/`;
        return output.split(/\s+/).find(word => word.startsWith(prefix) && /^\d+$/.test(word.slice(prefix.length)));
    }
    return undefined;
}

import { ToolContext } from '../core/contracts';

/** Forge implementations own protocol details; the caller retains approval and publication control. */
export interface ForgeDiagnostic {
    stage: 'discovery' | 'authentication' | 'lookup' | 'creation';
    code: 'cli_unavailable' | 'authentication_required' | 'command_failed' | 'timed_out' | 'invalid_response' | 'transport_error' | 'head_unconfirmed' | 'ambiguous_pull_requests' | 'permission_denied' | 'repository_unavailable' | 'connection_failed';
    message: string;
    exitCode?: number | null;
    signal?: string | null;
}
export type PullRequestResult =
    | { status: 'created' | 'existing'; url: string; headVerified: boolean; observedHead?: string; diagnostics: ForgeDiagnostic[] }
    | { status: 'unconfirmed'; diagnostics: ForgeDiagnostic[] };
export interface ForgeDestination { web: string; host: string; path: string; provider: string; }
export interface PublicationTarget { root: string; head: string; branch: string; base: string; }
export interface PullRequestClient {
    readonly provider: string;
    ensure(remote: ForgeDestination, target: PublicationTarget, title: string, description: string, context: ToolContext): Promise<PullRequestResult>;
}

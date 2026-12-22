import { ModelConnectionAdapter } from '../model-connections';
import { ChatGptService } from '../chatgpt-service';
import { ModelConnectionStatus, ModelRecovery, modelProblem, ModelProblemKind } from '../../common/model-connection';
export class ChatGptConnectionAdapter implements ModelConnectionAdapter {
    readonly id = 'openai-chatgpt';
    readonly name = 'ChatGPT';
    constructor(private readonly connection: ChatGptService) { }
    async status(problem: ModelProblemKind = 'unknown'): Promise<ModelConnectionStatus> {
        const status = await this.connection.status();
        const authentication = ['authentication', 'access', 'unknown', 'configuration'].includes(problem);
        const instructions = authentication ? ['Sign in to the connected ChatGPT account and grant model access. If access is still denied, check that account’s plan and permissions.']
            : problem === 'network' ? ['Check your internet connection, VPN and proxy. A network failure does not by itself mean your sign-in has expired.']
            : problem === 'quota' ? ['Check the connected account’s usage allowance and plan limits before retrying.']
            : problem === 'rate_limit' ? ['Wait for the provider’s rate limit to reset before continuing.']
            : problem === 'context_limit' ? ['The request exceeded the provider’s context limit. Check the task context budget before retrying; signing in again will not fix this.']
            : problem === 'request' ? ['The provider rejected the request. Review the model request and tool schemas; reconnecting may not resolve this.']
            : ['The provider response failed. Try continuing once the provider is available.'];
        return { providerId: this.id, name: 'ChatGPT', state: status.pending ? 'pending' : status.error ? 'error' : status.planEnabled ? 'connected' : status.signedIn ? 'error' : 'disconnected', account: status.email,
            problem: status.problem || (status.error ? modelProblem(this.id, 'authentication') : !status.signedIn ? modelProblem(this.id, 'authentication') : !status.planEnabled && !status.pending ? modelProblem(this.id, 'access') : undefined),
            actions: status.pending || !authentication ? [] : [{ id: 'sign-in', label: status.signedIn ? 'Reconnect ChatGPT' : 'Connect ChatGPT' }],
            instructions: status.pending ? ['Finish sign-in in the browser, then return here.'] : [...instructions, 'After recovery, press Continue to retry the task. Reconnecting never restarts it automatically.'] };
    }
    async recover(action: string): Promise<ModelRecovery> { if (action !== 'sign-in') throw new Error('Unsupported connection action.'); return { kind: 'browser', url: (await this.connection.startLogin()).authUrl }; }
    cancel(): Promise<void> { return this.connection.cancel(); }
}

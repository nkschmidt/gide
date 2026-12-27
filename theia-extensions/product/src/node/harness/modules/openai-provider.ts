import { openAiTools } from './openai-tool-schema';
import { providerReportedError } from '../../model-provider-errors';
import { ModelConnectionError, modelProblem } from '../../../common/model-connection';
import { Message } from '../../../common/task-service';
import { ChatGptService } from '../../chatgpt-service';
import { ModelProvider, ModelReply, ModelResponseObserver, ModelTurnPolicy, ModelProtocolError, ToolDefinition } from '../core/contracts';
import { modelInput } from '../core/model-input';

type Usage = { input_tokens?: number; output_tokens?: number; input_tokens_details?: { cached_tokens?: number } };
type OutputItem = { type: string; call_id?: string; name?: string; arguments?: string; content?: { type: string; text?: string; refusal?: string }[] };
export class ProviderError extends ModelConnectionError { constructor(message: string) { super({ ...modelProblem('openai-chatgpt', 'response'), message }); this.name = 'ProviderError'; } }
export class OpenAiProvider implements ModelProvider {
    readonly id = 'openai-chatgpt';
    readonly name = 'ChatGPT';
    constructor(private readonly connection: ChatGptService) { }
    async capabilities(signal: AbortSignal): Promise<import('../core/contracts').ModelCapabilities> {
        const model = await this.connection.selectedModel(signal);
        return { ...(Number.isSafeInteger(model.context_window) && model.context_window! >= 16000 ? { contextWindowTokens: model.context_window } : {}), ...(Number.isSafeInteger(model.max_output_tokens) && model.max_output_tokens! > 0 ? { maximumOutputTokens: model.max_output_tokens } : {}), reasoningEfforts: model.supported_reasoning_efforts };
    }
    async respond(messages: Message[], tools: ToolDefinition[], instructions: string, signal: AbortSignal, policy: ModelTurnPolicy = { allowMessage: true }, observer?: ModelResponseObserver): Promise<ModelReply> {
        if (!policy.allowMessage && !tools.length) throw new ModelProtocolError('This workflow needs tools for its explicit turn outcomes.');
        const input = modelInput(messages);
        let response: Response;
        try { response = await this.connection.streamResponse(input, instructions, openAiTools(tools), signal, policy.allowMessage ? 'auto' : 'required', policy.maxToolCalls ?? 8, policy.request); }
        catch (error) { signal.throwIfAborted(); throw error instanceof ModelConnectionError ? error : new ModelConnectionError(modelProblem(this.id, 'network')); }
        if (!response.body) throw new ProviderError('OpenAI returned an empty response.');
        const reader = response.body.getReader(); const decoder = new TextDecoder();
        const parts = new Map<string, { output: number; content: number; text: string }>();
        let buffer = ''; let bytes = 0; let final: { output?: OutputItem[]; status?: string; usage?: Usage } | undefined;
        const consume = (frame: string) => {
            const data = frame.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
            if (!data || data === '[DONE]') return;
            let event: { type: string; delta?: string; output_index?: number; content_index?: number; error?: unknown; response?: { output?: OutputItem[]; status?: string; error?: unknown; usage?: Usage } };
            try { event = JSON.parse(data); } catch { throw new ProviderError('OpenAI returned an invalid event.'); }
            if (event.type === 'response.failed' || event.type === 'response.incomplete' || event.type === 'error') throw providerReportedError(this.id, event.response?.error || event.error || event, { tools: tools.map(tool => tool.name) });
            if (observer && ['response.output_text.delta', 'response.refusal.delta'].includes(event.type) && typeof event.delta === 'string') {
                const output = event.output_index ?? 0; const content = event.content_index ?? 0;
                if (!Number.isInteger(output) || !Number.isInteger(content) || output < 0 || output > 100 || content < 0 || content > 100) throw new ProviderError('OpenAI returned an invalid text segment.');
                const key = `${output}:${content}`; const part = parts.get(key) || { output, content, text: '' };
                part.text += event.delta; parts.set(key, part);
                observer.onText([...parts.values()].sort((a,b) => a.output - b.output || a.content - b.content).map(item => item.text).join('\n'));
            }
            if (event.type === 'response.completed') final = event.response;
        };
        try {
            for (;;) {
                signal.throwIfAborted(); const { value, done } = await reader.read();
                if (done) { buffer += decoder.decode(); break; }
                bytes += value.byteLength; if (bytes > 2000000) throw new ProviderError('Provider response exceeded the initial size limit.');
                buffer += decoder.decode(value, { stream: true }); buffer = buffer.replace(/\r\n/g, '\n');
                let boundary: number;
                while ((boundary = buffer.indexOf('\n\n')) >= 0) { consume(buffer.slice(0, boundary)); buffer = buffer.slice(boundary + 2); }
            }
            if (buffer.trim()) consume(buffer);
        } catch (error) { signal.throwIfAborted(); throw error instanceof ModelConnectionError ? error : new ModelConnectionError(modelProblem(this.id, 'network')); } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
        if (!final?.output || final.status !== 'completed') throw new ProviderError('The response stream ended before completion. No actions were executed.');
        const calls = final.output.filter(item => item.type === 'function_call').map(item => {
            let args: Record<string, unknown>;
            try { args = JSON.parse(item.arguments || '{}'); } catch { throw new ProviderError('The model returned invalid action parameters.'); }
            if (!item.call_id || !item.name || !args || Array.isArray(args) || typeof args !== 'object') throw new ProviderError('The model returned an invalid action.');
            return { id: item.call_id, tool: item.name, args };
        });
        const text = final.output.flatMap(item => item.type === 'message' ? (item.content || []).map(part => part.text || part.refusal || '') : []).join('\n');
        if (!text && !calls.length) throw new ProviderError('OpenAI returned no message or action. You can continue the task.');
        return { outcome: calls.length ? 'actions' : 'message', text, calls, continuation: final.output, ...(final.usage ? { usage: { inputTokens: final.usage.input_tokens!, outputTokens: final.usage.output_tokens!, cachedInputTokens: final.usage.input_tokens_details?.cached_tokens ?? 0 } } : {}) };
    }
}

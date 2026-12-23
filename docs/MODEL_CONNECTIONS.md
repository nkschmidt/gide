# Model connection recovery

Model failures and connection recovery are separate from task/workflow state transitions.

- `common/model-connection.ts` defines safe diagnostic data, connection status, recovery actions and the RPC service.
- `ModelConnections` registers provider-owned `ModelConnectionAdapter` implementations. The chat and task runtime do not select a login mechanism by provider name.
- An adapter exposes `status(problemKind)`, `recover(actionId)` and `cancel()`. Recovery can open a browser sign-in page or return instructions. Providers with API-key settings or other authentication flows can use the same contract.
- `ChatGptConnectionAdapter` reuses the existing machine-wide `ChatGptService` used during project setup. It does not create per-task credentials.

New model runs record their provider ID. A `ModelConnectionError` carries a `ModelProblem` that the runtime saves in the run's existing SQLite record. It includes a safe message, category and optional HTTP status, never raw HTTP bodies, tokens or request content. HTTP responses are classified by status and known error codes rather than message matching. Stream/protocol failures remain distinct from authentication failures. User cancellation is not a provider failure.

The chat asks the recorded provider's adapter for recovery actions and instructions. ChatGPT offers reconnect for session/access errors; network, quota, context and request failures receive their own instructions. A connection check can refresh expired credentials using the existing refresh flow. It does not call the model or resume the task.

After an interactive sign-in, the UI polls connection status while the attempt is pending and stops on completion, failure or cancellation. The task remains paused until the user explicitly presses Continue. Existing tasks whose failure predated structured diagnostics show an unknown-cause message and allow checking their connection; the original cause cannot be reconstructed from their old generic error.

To add a provider, register a connection adapter under the same ID as its `ModelProvider`, expose its supported recovery actions/instructions, and throw `ModelConnectionError` with safe diagnostic data at its transport boundary. No provider-specific task transitions or new chat error branches are required.

The OpenAI adapter preserves canonical tool schemas. It enables provider strict mode only for schemas with closed objects and all declared properties required; optional fields and open dictionaries use non-strict function definitions. It does not invent nullable required arguments or change tool handlers. This also applies recursively to grouped methods and project TypeScript handlers. Streamed error events are classified like HTTP errors, including known safe error codes and the affected tool name where available; HTTP 200 alone does not mean a streamed request succeeded.

## Project model providers

`ModelProviderRegistry` implements `ModelProviderSource`: catalog, explicit project selection and provider resolution. A new task snapshots the provider ID; changing the project selection affects future tasks, not a running task or its checkpoints. `ModelTaskSummarizer` resolves the same task provider. Runtime actions, workflow transitions, context preparation, approvals and policies remain provider-independent.

Project setup and the Models page share `ModelSetup` and the connection registry. Project selection is stored in hidden `models.json` (`schemaVersion: 1`, `providerId`); no credentials are stored in the project. This is the current format; old model YAML is not imported. For an existing development project, choose and save its connection on Models before creating new tasks.

## Official Claude Code CLI

Install the official **native** Claude Code executable and run `claude auth login` yourself. On Models choose **Claude (local CLI)**, check the connection, then save. Authentication, refresh and billing remain owned by the unmodified official CLI. The IDE does not read OAuth files, extract tokens, impersonate the Anthropic API, or embed Claude Code's agent loop into the workflow engine. API-key authentication configured for the CLI follows the CLI's own billing rules.

`ClaudeCliProvider` implements the same `ModelProvider` contract as ChatGPT. Each inference starts a bounded CLI subprocess in an empty temporary working directory. History, enabled host-tool schemas and kernel instructions are delivered via stdin. The request uses print mode, a fixed system prompt and JSON schema. Native tools, MCP, slash commands, persistent sessions, automatic memory and ordinary hooks/plugins are disabled using official CLI flags/settings. The adapter verifies required flags before enabling the connection and rejects unsupported versions rather than falling back to an unrestricted invocation. No project environment profile is merged into this process; machine settings needed by native authentication/proxy handling remain available.

Claude returns either text or structured requests for host tools. The adapter validates the envelope, enabled names and arguments, generates call IDs, and returns requests to the existing kernel. The CLI never receives a repository working directory or a host-tool execution bridge. Even a valid request must pass the kernel's current workflow, policy, environment and approval checks. Tool results and memory references are returned on the next stateless inference. There is no separate Claude conversation database or Claude-managed task memory.

`NativeProviderProcess` is shell-free, limits time and combined stdout/stderr, supports AbortSignal, terminates the child process tree, and does not persist raw CLI output. Model failures become safe `ModelConnectionError` diagnostics; raw stderr and credentials are not shown in chat. Connection recovery uses the same instruction-based interface available to any provider, and never resumes the task automatically.

The official CLI and the operating-system administrator are trusted dependencies. Claude's administratively enforced configuration may take precedence over command-line settings, including managed hooks. This integration does not claim to bypass enterprise-managed policy or provide an operating-system isolation boundary. Such deployments must verify their enforced CLI configuration separately; use an unmanaged native CLI installation for the ordinary setup described here.

References: [headless CLI](https://code.claude.com/docs/en/headless), [CLI options](https://code.claude.com/docs/en/cli-reference), [settings precedence](https://code.claude.com/docs/en/settings-reference), [terms and embedding](https://code.claude.com/docs/en/legal-and-compliance). `--bare` is intentionally not used: its documented authentication behavior excludes subscription OAuth.

## Streaming response display

`ModelProvider.respond` accepts an optional `ModelResponseObserver`. Its `onText` callback supplies the current user-facing text snapshot, allowing replacement as well as growth. It never contains reasoning, tool-call arguments or an approval decision. ChatGPT's adapter projects text/refusal events from SSE into this interface; adapters that only return a final structured reply continue to work without streaming callbacks.

The runtime stores previews in a separate `ModelProgressStore`, exposed through task snapshots. Previews are bounded, task/turn scoped and provisional. They are excluded from canonical messages, checkpoints and model history. A valid completed reply is committed once, after which the preview is removed. Cancelled or failed streams show an interrupted preview; late callbacks cannot restart a task, mutate its completed history or replace a newer response. Previews are ephemeral and are not restored after an IDE restart. Tool calls execute only after complete response validation and the normal policy/approval pipeline.

`ModelTurnPolicy.responseStyle` expresses provider-neutral response preferences. The kernel defaults user-facing replies to concise while respecting explicit requests for detail, essential evidence and uncertainty. This preference does not reduce tool payloads or research coverage. `Timing` records time to first streamed text separately from the whole model response; the first-text interval is nested within the response duration and is absent for turns without streamed user-facing text.

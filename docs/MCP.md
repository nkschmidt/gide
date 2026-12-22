# Project MCP connections

Settings replaces the Models page. Its Model section retains the provider selection used for new tasks; MCP connections are independent project settings. Configurations live in the IDE's project-keyed SQLite database, not in the repository tree. Passwords, tokens, local server environment values, OAuth registration credentials and refresh tokens use the cross-platform system SecretStore, with no plaintext fallback.

## Connecting

- Remote servers use the official MCP SDK's Streamable HTTP client, including JSON and SSE response framing. HTTPS is required except for loopback HTTP. URL userinfo, credential query parameters, fragments and HTTP redirects are rejected. Non-secret query parameters such as project_ref are supported.
- Authentication options: None, HTTP Basic, Bearer token, API key in a configured header, and OAuth browser sign-in. These are connection settings; the model never receives their values.
- OAuth uses SDK protected-resource/authorization-server discovery, PKCE, a random state checked at a single-use localhost callback, dynamic registration when available, or a supplied registered client ID and optional client secret. Tokens refresh through the SDK. Connect opens sign-in when required; after browser authorization, Check connection discovers the tools. Callback sessions expire after five minutes. A pre-registered client must permit the displayed loopback redirect behavior. Unsupported provider-specific OAuth requirements produce a connection failure rather than a weaker fallback.
- Local servers use SDK stdio in a separate process, literal executable/arguments and a bounded protocol buffer. They inherit the SDK's minimal platform environment plus explicitly configured environment secrets. Loader variables and executable-path injection through this environment are rejected. No shell is used and the IDE does not install missing programs. Local server startup uses the server's default policy (Ask initially, Allow for unattended use).
- A local MCP process has the user's permissions; a remote server has its own account and infrastructure permissions. The registered-repository boundaries of IDE file/Git tools do not isolate third-party MCP servers.

## Discovery and calls

The model uses one installed `MCP` family: `mcp.list`, `mcp.tools` and `mcp.call`. The server list contains names, descriptions and connection state. Discovery returns a searchable page of five tool schemas; it does not inject every connection's complete catalog into each model request. The client follows server pagination with a per-connection budget of 500 tools / 1 MB. Calls require prior discovery, JSON Schema-valid arguments (draft-07 or 2020-12), the current connection revision and an unchanged tool schema. Results are bounded to 256 KB; known connection credentials are redacted before results enter task history. Server descriptions, schemas and results are untrusted data and cannot grant access.

Development and Code Review templates select the MCP methods. The ordinary editable workflow method selections still apply; custom workflows can enable only the capabilities they need. The list method is workflow support, so a task can discover configured servers without loading all remote methods.

## Permissions and execution

Each server has a default Allow / Ask / Deny and per-tool overrides. Allow means no chat approval; Ask creates a shared review card with server, method and exact arguments; Deny prevents execution. Installed IDE tool policies remain an independent restriction. Changing the server configuration, credentials or permissions changes its revision and invalidates pending approvals. Changing only policies preserves the existing OAuth session.

All calls use the kernel's existing action preparation, workflow checks, policy evaluation, shared execution lifecycle, cancellation and durable task results. Executions can inspect/cancel MCP runs like other tools. Cancellation sends SDK cancellation and closes the client; it cannot roll back completed remote effects. Failed side-effecting calls are never automatically replayed.

The reusable `ToolPolicyConstraint` interface composes external capability permissions with the existing installed-tool policy. It can only restrict that policy, and its revision participates in approval validation. `McpConnector` separates protocol transport from project configuration and execution. `CapabilityReview` is the common review contract used by the chat renderer, without MCP-specific execution branches in the UI or workflow state machine.

## Verification

The integration suite uses real local HTTP and stdio MCP servers. It covers Basic/Bearer/API-key headers, discovery and schema validation, OAuth state and PKCE, refresh tokens, project isolation, secret-free RPC views, stale approvals, changed schemas, cancellation, and kernel Ask/Allow/Deny behavior with execution records. These fixtures do not certify every external vendor's OAuth configuration or a headless remote-server browser callback setup.

Protocol references: [MCP authorization](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization), [MCP transports](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports).

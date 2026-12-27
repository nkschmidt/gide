# Conversation channels

The IDE and Telegram consume the same semantic conversation document and submit commands through `ConversationService`. A channel is a client of the task engine: it cannot execute a tool, advance a workflow, grant access, or answer an approval outside the existing task operations.

## Connect Telegram

1. Open a project's **Settings → Telegram**.
2. Enter a bot token from BotFather and your numeric personal Telegram user ID.
3. Enable the connection and save it. The adapter enables private-chat topics, the topic sidebar and message-backed callbacks.
4. Open the bot in Telegram and send `/start`. Use **Tasks** to browse the project's task topics or **New task** to create one.
5. Send text or a voice note inside the task's topic. Questions, tool reviews and approvals appear there as buttons. A workflow continuation keeps the same task topic.

A separate bot is required for each connected project. Only the configured user in their private chat is accepted. Groups and other users are ignored. An existing webhook is reported as a connection error; the IDE never removes it automatically. Running the same bot from another IDE instance can cause a polling conflict.

The IDE backend must remain running, including when started with `--headless`. Connections belong to projects but are supervised independently of the project currently open in the browser. Closing the IDE stops delivery and incoming processing; it does not start a hosted background service.

## Voice notes

Telegram Ogg/Opus voice notes are downloaded from Telegram and decoded locally using packaged WASM. The shared local speech service transcribes them, preserving the recognized language. No external transcription API is used. Desktop dictation and Telegram share a cancellable recognition queue.

Voice notes are limited to **two minutes and 4 MB**. The local speech model must be ready and the system credential store available. On a headless Linux machine, the credential store requires an unlocked Secret Service session and libsecret/session D-Bus, just like environment secrets.

## Responsibilities

- `common/conversation-service.ts`: commands, semantic blocks, controls, adapter interface and interaction guards.
- `common/conversation-document.ts`: one pure projection of the public task snapshot, used by both clients. It includes messages, streamed previews, tool results, questions, proposals, workflow reviews and task controls.
- `node/conversations/service.ts`: validates project ownership, current execution, terminal state and current interaction, then delegates to `TaskService`. Existing approval fingerprints, policies and workflow checks remain authoritative.
- `browser/conversation-entry.tsx`: IDE rendering. The editable tool-proposal form remains an IDE capability; Telegram can approve or reject the exact proposed definition.
- `node/conversations/channels.ts`: publishes changed conversation documents through an adapter interface.
- `node/telegram`: Telegram-only authentication, topic addressing, safe HTML rendering, navigation, buttons, pacing, polling and durable delivery receipts.
- `node/conversations/media.ts`: audio decoding and local transcription interfaces; the task engine receives an ordinary text message.

Transport credentials, Telegram thread IDs, callback payloads and navigation never enter model context or workflow definitions. Tool reviews contain the same public arguments and review information shown by the IDE, not private prepared execution data or environment values. Connecting Telegram intentionally sends that public conversation content to Telegram.

## Reliability and history

Task-to-topic mappings, polling cursors and delivery receipts survive restarts. Task creation and message submission use stable request IDs. Duplicate incoming updates are ignored. Message provenance is stored independently of its text: an adapter can avoid echoing text already entered in that same client. IDE messages still mirror to Telegram; voice notes can show their local text transcript. Explicit history replay includes all messages. Provenance never grants permissions and is excluded from provider wire input. Changed or answered approvals and buttons from another topic or execution are rejected by the common input boundary and existing engine checks.

A claimed input interrupted by shutdown is **not automatically replayed**, because its effects may already have happened. The bot asks the user to inspect the task and resend only if needed. Confirmed outgoing chunks resume from their receipts; a network timeout after Telegram accepted a message can still cause a duplicate. The complete task history remains in the IDE.

Topics are automatically synchronized for all user-visible tasks in the connected project, including older inactive and completed tasks. The transport-neutral publisher automatically requests only the latest 20 public timeline records of the current execution through the conversation interface, plus authoritative pending questions and approval actions even when they precede that window. The shared conversation publication interface distinguishes attention, recent-page and explicit-history delivery. The publisher first sends current decisions across all tasks, then sends their recent pages; one task's transcript cannot precede another task's already-known approval. Tasks awaiting a decision are inspected before background tasks. Actionable questions and approvals are delivered before ordinary records; current recovery controls also precede background content. This delivery order does not change chronological IDE history or authorize any action. Older transcript bodies are never traversed by automatic publication. A **Load earlier messages** button starts from the recent page cursor; `/history` loads the latest 20 records separately. **Load earlier** fetches the preceding 20 records with a stable server cursor; **Latest messages** returns to the recent page. A rate-limited page resumes from confirmed delivery receipts instead of repeating its delivered chunks. **Tasks** offers paginated navigation across those topics. New events and outstanding approvals are mirrored automatically. Technical details and long code/JSON use native expandable blockquotes; short code retains monospace formatting. Telegram forbids nesting code/pre entities inside expandable quotes, so folded content is escaped plain text. Long content is split into balanced Telegram HTML messages, and execution controls appear only after the complete review has been delivered. Pending approval buttons refresh before expiry. The adapter tracks delivered controls and clears keyboards for answered requests even when their original card has left the recent window. Every button still passes the shared execution and interaction guards; delivery receipts never grant permissions.

Connection failures retry while the IDE runs and appear in project settings. They do not cancel or restart model runs. Token changes revoke old callbacks; changing the bot or allowed user creates a fresh channel binding. Tokens use the cross-platform `SecretStore`; metadata and task history never contain them, and no plaintext credential fallback is used.

Recovery controls are posted after the current failure instead of silently updating a control message far above it. A later failed attempt gets a new recovery footer even if its available actions are identical; buttons on the previous footer are cleared. Continue uses the same conversation command and engine checks as the IDE.

## Bounded IDE history and presentation

Opening an IDE chat requests the latest 20 public timeline records directly from storage. Scrolling within 320 pixels of the top automatically prefetches 20 earlier records without a load button and preserves the visible scroll position. Stable cursors are scoped to a task execution and remain valid when new records arrive. Tool results are hydrated only for the selected page. Current pending interactions remain available even if their original card precedes the page; cached, answered interactions lose their controls. Full provider history and the durable action journal are unchanged.

The shared conversation content interface lets each tool expose human-readable primary content without exposing prepared execution data. Shell supplies the exact script and textual output, including exit status. Telegram displays these in expandable sections and omits diagnostic execution-review metadata. Pending approval reasons remain visible; existing policies, exact-script approval fingerprints and current-interaction checks still apply. The IDE can retain diagnostic details.

The task sidebar uses a shared state-derived activity indicator: a spinner while the model is working and a blue dot when user attention is required. Scheduled tasks retain their next-run detail.

Telegram HTTP 429 responses provide a `retry_after` deadline. The adapter waits until that deadline before making more requests, exposes a timed waiting state in Settings and cancels the wait on shutdown. Confirmed deliveries are retained. Input throttled before task dispatch can be retried; an input whose dispatch has begun is never automatically replayed. A failed callback acknowledgement alone does not discard an otherwise valid approved action.

## Tool lifecycle status

A requested tool call is **Queued** until its dispatch begins. **Preparing** covers capability resolution, argument preparation and policy evaluation; **Running** starts when execution begins. Independent reads prepared for a batch return to Queued until their execution slot starts. Waiting for approval remains a separate state.

Middleware can declare an activity label per hook through `ToolMiddleware.activity`. The pipeline reports that activity through the optional `ToolActivityReporter` interface for the duration of the hook, with cleanup on success, failure and cancellation. The local-model middleware declares **Local review** only for its assessor. Both IDE and Telegram render this separate activity from the common conversation document; neither infers it from a tool name or general lifecycle state. Recovery classifies interrupted preparation as not executed and clears stale activity without replaying the tool. These display states do not change policy evaluation or approval fingerprints.

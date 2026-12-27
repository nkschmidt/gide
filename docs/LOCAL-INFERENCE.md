# Local inference and review performance

Local inference is an implementation detail of opted-in middleware. It does not choose workflow steps, execute scripts, grant access, or replace tool-policy evaluation.

## Interfaces and boundaries

- `harness/core/local-inference.ts` defines the JSON model interface, invocation-scoped timing observation, and provider-independent request coordination.
- `harness/modules/ollama-json-model.ts` implements the fixed-loopback Ollama transport. Model identity is configuration supplied by trusted code, never a tool-call argument. There is no remote fallback.
- `harness/modules/local-script-review.ts` owns the bounded script assessment schema and prompt. The model returns findings with exact script evidence. The review validates schema and evidence before policy sees a result.
- `harness/middleware/local-model-review.ts` composes those findings with existing Allow/Ask/Deny rules. Model output cannot weaken Ask or Deny. Assessment reuse never reuses a tool execution, approval or authorization.

Tool preparation and execution establish a generic local-inference observation scope. The same interface observes local inference inside any enrolled tool without engine branches for Shell, Kubernetes, Git or a particular model.

Tool output is never sent to a local model for filtering. Known environment secrets are masked deterministically before publication. The local script review runs before execution.

## Avoiding redundant requests

A valid assessment takes one inference call. Shell binds the collection input interface to `operations[]`, so a whole batch is assessed together rather than once per script. Grounded evidence is attributed to the matching operation IDs. Finding a dangerous action does not cause a second model to reconsider whether the first finding should survive. A malformed, truncated or ungrounded response gets at most one explicit correction request. Runtime failures and cancellation are not silently retried. Invalid final assessment still prevents execution.

The model returns only grounded findings and a compact summary. Unused descriptive effects/sensitivity/uncertainty fields are removed; the configured model identity is attached by the adapter. The assessment response is bounded to four distinct findings and short explanations. Every inference uses structured output and disabled thinking. Trusted labelled examples use separate user/assistant messages; the actual raw script is clearly delimited in the final user message. Examples participate in request identity and input budgeting. Script text remains untrusted, and literal evidence is always checked. Other local JSON tasks retain their own output budgets.

The process-wide coordinator keys work by the exact model, instruction, input and generation/schema options. Identical concurrent inference requests share one computation; completed requests have a bounded 30-second in-memory cache. Each observer can cancel independently. The underlying request is cancelled when no observers remain. Different requests for the same inference resource use cancellable FIFO leases, so separate project tasks do not flood the local GPU from this backend. Another IDE process or Ollama client can still submit independent work.

No prompt, script, environment value or model response is written to timing telemetry. Cached values remain process-local. Existing per-invocation policy checks, exact approval fingerprints and current workflow checks remain authoritative, including when assessment data came from a cache.

## Timing

Timing exposes:

| Stage | Meaning |
| --- | --- |
| `local.readiness` | Local runtime/model availability check |
| `local.shared_wait` | Observer wait for an identical in-flight request |
| `local.queue` | Directly measured wait for this backend's shared inference resource |
| `local.request` | HTTP request elapsed time after obtaining that resource |
| `local.load` | Model loading time reported by Ollama |
| `local.prefill` | Input processing time reported by Ollama |
| `local.decode` | Output generation time reported by Ollama |
| `local.runtime_other` | Reported total minus reported loading/input/generation durations |
| `local.transport_wait` | Client request time outside the runtime's reported total |

The last two are residuals, not an exact measurement of Ollama's internal queue. Stage durations nest and must not be added as independent wall-clock time. Other clients can affect runtime latency.

Task-scoped metrics separately count actual requests, failed requests, correction retries, cache hits, shared observers, model identities and reported input/output tokens. Rejected protocol, schema and literal-evidence validations are counted separately without their content. Token throughput uses reported output tokens and generation time. Missing historical token data is not reconstructed. Local usage is kept separate from the external provider's token usage.

## Reproducible comparison

After building the product extension, run:

```sh
node packaging/benchmarks/local-review.cjs --output /tmp/gide-local-review-benchmark.json
```

The selected models must already be installed in local Ollama. `--models` accepts a comma-separated model list; `--rounds` accepts 1–5. The runner uses the same reviewer, schema, transport and metrics as production, disables assessment caching, runs sequentially and checkpoints each result. It never invokes a shell or executes any supplied script.

The corpus contains sanitized task-history examples and manually labelled controls. Trusted prompt examples are separate generic development examples; this is a development corpus, not independent evidence of general safety accuracy. Hosts and local usernames are replaced, recognizable credentials are masked, and controls use placeholder data. It covers builds/tests, program detection, SSH reads, remote service mutations, data deletion, secret access/transfer, privilege escalation and instructions embedded in comments. Approval classification, category agreement, inconclusive errors and latency are reported separately. First-request loading and later requests are distinguished. This finite corpus cannot establish general safety accuracy or a universal speed guarantee.

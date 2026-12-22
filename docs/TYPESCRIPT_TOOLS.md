# Project tools with TypeScript handlers

An IDE tool method can use `typescript-handler` instead of `local-process` or an installed `handler`. It uses the same Tools catalog, model proposal interaction, workflow tool selection, policies, exact-run approvals, execution history and cancellation interfaces.

## Definition

The source and input schema live in the tool manifest; no external source path, executable download or package installer is needed. Example IDE catalog definition `repository-info.json` (managed through Tools):

```json
{
  "schemaVersion": 2,
  "id": "repository-info",
  "toolName": "project_repository_info",
  "name": "Repository info",
  "description": "Report the selected repository's directory name.",
  "implementation": {
    "executor": "methods",
    "configuration": {
      "methods": [{
        "id": "inspect",
        "name": "Inspect",
        "description": "Report repository information.",
        "implementation": {
          "executor": "typescript-handler",
          "configuration": {
            "source": "import { basename } from 'node:path';\nexport default async function(input: { label: string }, context: { repository: { id: string; root: string } }) {\n  return { label: input.label, repository: context.repository.id, directory: basename(context.repository.root) };\n}\n",
            "inputSchema": {
              "type": "object",
              "properties": { "label": { "type": "string" } },
              "required": ["label"],
              "additionalProperties": false
            },
            "timeoutSeconds": 30,
            "outputLimit": 32768
          }
        }
      }]
    }
  },
  "policy": { "inspect--execute": "ask" }
}
```

The model discovers the configuration through `tools.implementations` and submits the complete manifest using `tools.propose`. The existing proposal card shows editable source, input schema, limits and policy. Approval saves the definition and records IDE-wide installation consent on this machine; rejecting it installs and executes nothing. A manually added or edited manifest must be reviewed and saved in Tools before the code can run.

Saving checks TypeScript syntax and compiles it to CommonJS JavaScript without executing it. This is transpilation, not full TypeScript type checking. Node built-in imports use the `node:` prefix. Third-party dependencies and multi-file packages are not installed in this version. Source is limited to 24,000 UTF-8 bytes and the input schema to 8,000 bytes; the enclosing tool manifest also has its existing size limit.

## Invocation

After approval, the grouped method's model call is:

```json
{
  "call": {
    "method": "inspect",
    "arguments": {
      "repository": "back",
      "input": { "label": "Backend" }
    }
  }
}
```

The selected repository must be registered in the current project. Its current root is resolved by the existing repository validator; it is not stored in the tool definition. Input is validated against the declared JSON Schema. The default-exported function receives `(input, context)` and must return JSON-serializable data. Its result and any stdout/stderr are captured in bounded execution output. Run input is limited to 16,000 UTF-8 bytes.

Installing a tool does **not** enable it in the current workflow step. Add its method through the existing workflow tool selection or approve a `workflow.request_tools` request. Allow, Ask and Deny continue to apply independently of installation consent.

## Execution and consent

Each run launches a fresh Node process, including when GIDE itself runs in Electron. The IDE process never evaluates the proposed JavaScript. Runtime inputs and compiled source travel through stdin, not a shell. Existing process-group cancellation, timeout, output limits, durable execution records and before/after repository observations remain in effect. Code, configuration, executable, environment and source changes invalidate a prepared run.

Installation consent is stored under the application's runtime data directory, keyed by tool ID and configuration digest. It is not part of project architectural memory or the tool manifest. The same approved installation is reused across IDE projects; execution policies are resolved separately for each project. New or modified code/schema needs consent on the machine where it runs. Saving the reviewed tool grants that consent; an access policy set to Allow cannot replace it.

**A separate process is not an OS sandbox.** A handler runs with the user's filesystem and network permissions, with the selected repository as its working directory. Repository selection validates the launch target, but arbitrary approved code can access other paths or spawn commands. The environment is restricted and uses an application-specific home/cache; ordinary credentials and tool configuration are not automatically inherited. Output is sent to the model without secret filtering. Only approve code you intend to run with these permissions.

## Extension points

`ExecutionAdapter.inputSchemaFor` supplies implementation-specific model inputs. The optional `approveInstallation` hook records consent only during an explicitly approved definition save through `ProjectTools.save` (saving policy rules alone never approves code); method groups delegate it to their child implementations. `ProcessImplementation` supplies policy-controlled runtime registration for every execution adapter. Future adapters can use these interfaces without adding tool-specific branches to the task runtime.

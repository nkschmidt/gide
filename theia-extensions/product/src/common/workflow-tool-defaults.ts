export const McpWorkflowTools: readonly string[] = ['builtin.mcp#list', 'builtin.mcp#tools', 'builtin.mcp#call'];
export const TaskManagementTools: readonly string[] = ['builtin.tasks#search', 'builtin.tasks#get', 'builtin.tasks#create'];
export const ContextReadTools: readonly string[] = ['builtin.context#index', 'builtin.context#get'];

/** Initial selections for the Development template, not an inherited restriction. */
const developmentTools: Record<string, string[]> = {
    "understand": [
        "builtin.repositories#list",
        "builtin.repositories#browse",
        "builtin.files#search",
        "builtin.files#find",
        "builtin.files#read",
        "builtin.git#status"
    ],
    "verify-base": [
        "builtin.repositories#list",
        "builtin.git#status",
        "builtin.git#diff",
        "builtin.git#command",
        "builtin.changesets#list",
        "builtin.changesets#read",
        "builtin.workflow#get"
    ],
    "study": [
        "builtin.git#command",
        "builtin.shell#run",
        "builtin.repositories#list",
        "builtin.repositories#browse",
        "builtin.files#search",
        "builtin.files#find",
        "builtin.files#read",
        "builtin.git#status",
        "builtin.git#diff",
        "builtin.changesets#list",
        "builtin.changesets#read",
        "builtin.workflow#get"
    ],
    "changeset": [
        "builtin.repositories#list",
        "builtin.repositories#browse",
        "builtin.files#search",
        "builtin.files#find",
        "builtin.files#read",
        "builtin.changesets#list",
        "builtin.changesets#read",
        "builtin.changesets#write"
    ],
    "prepare-git": [
        "builtin.repositories#list",
        "builtin.files#search",
        "builtin.files#find",
        "builtin.git#status",
        "builtin.git#command",
        "builtin.git#prepare_branch",
        "builtin.changesets#read",
        "builtin.changesets#notes",
        "builtin.changesets#progress"
    ],
    "implement": [
        "builtin.shell#run",
        "builtin.tools#list",
        "builtin.tools#get",
        "builtin.docker#connection",
        "builtin.docker#read",
        "builtin.docker#build",
        "builtin.docker#run",
        "builtin.docker#exec",
        "builtin.docker#remove",
        "builtin.repositories#list",
        "builtin.repositories#browse",
        "builtin.files#search",
        "builtin.files#find",
        "builtin.files#read",
        "builtin.git#status",
        "builtin.git#diff",
        "builtin.git#command",
        "builtin.files#edit",
        "builtin.files#replace",
        "builtin.files#replace_range",
        "builtin.changesets#read",
        "builtin.changesets#notes",
        "builtin.changesets#progress"
    ],
    "review-implementation": [
        "builtin.repositories#list",
        "builtin.repositories#browse",
        "builtin.files#search",
        "builtin.files#find",
        "builtin.files#read",
        "builtin.git#status",
        "builtin.git#diff",
        "builtin.changesets#list",
        "builtin.changesets#read",
        "builtin.changesets#progress"
    ],
    "verify": [
        "builtin.shell#run",
        "builtin.docker#connection",
        "builtin.docker#read",
        "builtin.docker#build",
        "builtin.docker#run",
        "builtin.docker#exec",
        "builtin.docker#remove",
        "builtin.repositories#list",
        "builtin.repositories#browse",
        "builtin.files#search",
        "builtin.files#find",
        "builtin.files#read",
        "builtin.git#status",
        "builtin.git#diff",
        "builtin.git#command",
        "builtin.tools#list",
        "builtin.tools#get",
        "builtin.tools#propose",
        "builtin.tools#implementations",
        "builtin.tools#get_execution",
        "builtin.tools#cancel_execution",
        "builtin.changesets#read",
        "builtin.changesets#notes",
        "builtin.changesets#progress"
    ],
    "commit": [
        "builtin.tools#list",
        "builtin.tools#get",
        "builtin.git#status",
        "builtin.git#command",
        "builtin.git#diff",
        "builtin.changesets#read",
        "builtin.changesets#notes",
        "builtin.changesets#progress"
    ],
    "pull-request": [
        "builtin.git#command",
        "builtin.tools#list",
        "builtin.tools#get",
        "builtin.git#status",
        "builtin.git#pull_request",
        "builtin.github#pull_request",
        "builtin.changesets#read",
        "builtin.changesets#notes",
        "builtin.changesets#progress"
    ],
    "complete": [
        "builtin.changesets#read"
    ]
};
export function initialStepTools(workflowId: string, stepId: string): string[] { return workflowId === 'development' && developmentTools[stepId] ? [...ContextReadTools, ...McpWorkflowTools, ...TaskManagementTools, ...developmentTools[stepId]] : []; }

import { Task, toolOperation } from '../../../common/task-service';
import { WorkflowRun } from '../../../common/workflow-run';
import { HarnessStore } from './contracts';
import { SafeToolError } from '../modules/file-tools';

export function workflowInput(store: HarnessStore, task: Task): { task: Task; workflow: WorkflowRun } {
    task = store.task(task.id);
    const sourceId = task.workflow?.input?.workflowRunId;
    const workflow = task.workflowHistory?.find(item => item.instanceId === sourceId && item.phase === 'completed');
    if (!workflow) throw new SafeToolError('This workflow has no completed source run.');
    return { task, workflow };
}

export function workflowInputOverview(store: HarnessStore, task: Task): object {
    const { task: source, workflow } = workflowInput(store, task);
    const reports = workflow?.results || [];
    const original = store.messageRecords(source.id).find(message => message.role === 'user' && !message.providerOnly);
    const artifacts = [...new Set(reports.flatMap(report => report.artifacts.map(artifact => artifact.path)))];
    const delivery = store.runs(source.id).filter(run => run.workflowRunId === workflow!.instanceId).flatMap(run => store.actions(run.id)).filter(action =>
        action.state === 'succeeded' && ['git_commit_changeset', 'git_pull_request', 'github_pull_request'].includes(toolOperation(action)))
        .slice(-20).flatMap(action => {
            try {
                const result = JSON.parse(action.result || '');
                return [{ repository: action.args.repository, operation: toolOperation(action), status: result.status, commit: result.commit, url: result.url }];
            } catch { return []; }
        });

    return {
        taskId: source.id, sourceWorkflowRunId: workflow!.instanceId,
        title: source.title,
        workflow: workflow?.name,
        historicalRequest: original?.text.slice(0, 2000),
        outcome: reports[reports.length - 1]?.summary.slice(0, 2000),
        artifacts: artifacts.slice(0, 20),
        delivery,
        repositoryBranches: Object.fromEntries(Object.entries(workflow?.branches || {}).slice(0, 20).map(([id, { commits, ...branch }]) => [id, { ...branch, commits: commits?.slice(-5) }])),
        stepReports: reports.map(report => ({ stepId: report.stepId, revision: report.revision, reference: `${workflow!.instanceId}/${report.stepId}@${report.revision}` })),
        moreDetails: 'Use task_memory.read_source to retrieve exact source step reports, messages and results.',
        authority: 'Historical context only; approvals are not inherited. Assess the new workflow independently and inspect current repository state.'
    };
}

import { resultIsCurrent } from '../core/workflow-machine';
import { WorkflowOperationAccess } from '../core/workflow-features';
import { StepResultValidator, WorkflowFeature } from '../core/workflow-features';
import { ToolContext } from '../core/contracts';
import { ChangeSetStore } from './changesets';
import { ChangeSetArtifacts } from './changeset-artifacts';
import { SafeToolError } from '../core/tool-errors';
export interface DevelopmentScope { repository: string; paths: string[]; baseBranch?: string; }
/** Development-only constraint. The generic engine neither knows these operations nor selects them. */
export class DevelopmentWorkflowAccess {
    private readonly artifacts = new ChangeSetArtifacts();
    constructor(private readonly workflow: WorkflowOperationAccess) {}
    async authorize(context: ToolContext, operation: string, repository?: string, path?: string): Promise<DevelopmentScope[]> {
        await this.workflow.authorize(context, operation);
        if (!['repository-edit', 'branch-create', 'repository-publish'].includes(operation)) return [];
        const task = this.workflow.store.task(context.taskId!); const allowed: DevelopmentScope[] = [];
        for (const artifact of task.workflow!.results.filter(result => result.approvedAt&&resultIsCurrent(task.workflow!,result)).flatMap(result => result.artifacts)) {
            const doc = await this.artifacts.read(task.projectPath, artifact.path);
            if (doc.digest !== artifact.digest) throw new SafeToolError('An approved ChangeSet changed. Reopen its step and obtain approval again.');
            allowed.push(...doc.scope.filter(scope => scope.repository === repository && (path === undefined || scope.paths.includes(path))));
        }
        if (!allowed.length) throw new SafeToolError('The repository or file is outside the approved ChangeSet scope. Revise the plan and obtain approval first.');
        return allowed;
    }
}
export const developmentWorkflowFeature: WorkflowFeature = {
    id: 'development-artifacts',
    guidance: () => 'DEVELOPMENT CAPABILITIES: Keep the implementation ChangeSet stable: scope, architecture, contracts and acceptance. Research observations use notes/progress. Current-step execution conditions use workflow.decide, bound to its exact statement and optional artifacts, without reopening the implementation plan. Decisions do not override enforced policies or tool approvals. Read item IDs and both digests before changesets.progress; progress changes preserve plan approval. The model decides status from actual evidence, never from a checkbox alone. Architecture memory stores only durable code-backed knowledge, never task progress, logs or test-run reports. Use context.update for a concrete reviewed memory change; otherwise justify unchanged context through its supplied maintenance protocol. These capability descriptions do not require a tool call when the current step does not need it.'
};
export function createDevelopmentResultValidators(): StepResultValidator[] {
    return [{ id: 'changeset-plan', name: 'Saved ChangeSet plan', description: 'Require a saved ChangeSet as a result of this step.', validate: async (result, context) => {
        if (!result.artifacts.length) throw new SafeToolError('Link the saved ChangeSet before completing this step.');
        const documents = new ChangeSetStore();
        for (const artifact of result.artifacts) { await documents.read(context.projectPath, artifact.path.replace(/^changesets\//, '')); }
    } }];
}

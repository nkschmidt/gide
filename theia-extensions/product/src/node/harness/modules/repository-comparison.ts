import { Task } from '../../../common/task-service';
import { ResourceComparison } from '../../../common/workflow-run';
import { workflowLineage } from '../core/workflow-lineage';
export function repositoryComparison(task: Task, repository: string): ResourceComparison | undefined {
    for (const workflow of workflowLineage(task)) {
        const scope = workflow.comparisons?.find(item => item.resource.type === 'repository' && item.resource.id === repository);
        if (scope) return scope;
        const branch = (workflow.branches || {})[repository];
        if (branch) return { resource: { type: 'repository', id: repository }, baseline: branch.head, origin: workflow.instanceId };
    }
    return undefined;
}
export function comparisonRepositories(task: Task): string[] {
    return [...new Set(workflowLineage(task).flatMap(workflow => [...Object.keys(workflow.branches || {}), ...(workflow.comparisons || []).filter(item => item.resource.type === 'repository').map(item => item.resource.id)]))];
}

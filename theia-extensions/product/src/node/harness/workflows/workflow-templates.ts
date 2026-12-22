import { WorkflowDefinition, workflowIssues, workflowNextIds } from '../../../common/workflow-service';
import { DevelopmentWorkflow } from './default-workflow';
import { CodeReviewWorkflow } from './code-review-workflow';

/** IDE-owned templates are copied at project creation, never inherited by project documents. */
export interface WorkflowTemplateSource { list(): WorkflowDefinition[]; }
export class BuiltinWorkflowTemplates implements WorkflowTemplateSource {
    private readonly templates: WorkflowDefinition[];
    constructor(definitions: readonly WorkflowDefinition[] = [DevelopmentWorkflow, CodeReviewWorkflow]) {
        const ids = new Set(definitions.map(item => item.id));
        if (ids.size !== definitions.length || definitions.some(item => !/^[a-z0-9][a-z0-9-]{0,99}$/.test(item.id) || workflowIssues(item.steps).length)) throw new Error('Invalid IDE workflow templates.');
        for (const definition of definitions) for (const id of workflowNextIds(definition.nextWorkflows)) if (!ids.has(id)) throw new Error('An IDE workflow template references an unknown continuation.');
        this.templates = structuredClone([...definitions]);
    }
    list(): WorkflowDefinition[] { return structuredClone(this.templates); }
}

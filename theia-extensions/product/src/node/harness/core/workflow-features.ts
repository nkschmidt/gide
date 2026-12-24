import { Task } from '../../../common/task-service';
import { WorkflowStep, WorkflowEvidenceProvider } from '../../../common/workflow-service';
import { CriterionResult, WorkflowArtifact } from '../../../common/workflow-run';
import { ToolContext, HarnessStore } from './contracts';
/** Contributions describe constraints and guidance; they never select or invoke the model's next action. */
export interface WorkflowFeature { readonly id: string; guidance?(task: Task): string; }
export interface StepResultSubmission { task: Task; step: WorkflowStep; artifacts: readonly WorkflowArtifact[]; criteria: readonly CriterionResult[]; summary: string; }
export interface StepResultValidator extends WorkflowEvidenceProvider { validate(result: StepResultSubmission, context: ToolContext): Promise<void>; }

/** Installed capabilities depend on this port, not the concrete workflow state machine. */
export interface WorkflowOperationAccess { readonly store: HarnessStore; authorize(context: ToolContext, operation: string): Promise<void>; }

import { createHash } from 'crypto';
import { WorkflowRun, WorkflowStepResult } from '../../../common/workflow-run';
import { WorkflowStep } from '../../../common/workflow-service';
import { SafeToolError } from './tool-errors';
export const BuiltinResultOutputs=['report','artifacts'] as const;
export const resultOutputs=(step:WorkflowStep):readonly string[]=>step.outputs||['report'];
export const dependencyOutputs=(step:WorkflowStep,id:string):readonly string[]=>step.inputBindings?.[id]||['report'];
export function recordedResult(workflow:WorkflowRun,id:string,revision:number):WorkflowStepResult|undefined{
    const candidates=[...workflow.results,...(workflow.history||[]).map(item=>item.result)];
    return candidates.find(result=>result.stepId===id&&result.revision===revision);
}
const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
/** Only stored engine evidence is read here; model claims never determine output identity. */
export function resultFingerprint(workflow: WorkflowRun, result: WorkflowStepResult, outputs: readonly string[]): string {
    const step = workflow.steps.find(item => item.id === result.stepId);
    if (!step || !Array.isArray(result.artifacts) || !outputs.length) throw new SafeToolError('Workflow result evidence is missing.');
    const values = [...outputs].sort().map(id => {
        if (!resultOutputs(step).includes(id)) throw new SafeToolError('Workflow output is not declared.');
        if (id === 'artifacts') return [id, [...result.artifacts].sort((a, b) => a.path.localeCompare(b.path))];
        if (id === 'report') return [id, { summary: result.summary, ready: result.ready, done: result.done, artifacts: result.artifacts, observations: result.observations || {}, decisions: result.decisions || [] }];
        const observation = result.observations?.[id];
        if (!observation || typeof observation.fingerprint !== 'string' || !observation.fingerprint.trim()) throw new SafeToolError('Workflow output evidence is missing.');
        return [id, observation.fingerprint];
    });
    // Inputs determine eligibility in resultIsCurrent; they do not change the identity of an unchanged output.
    return digest(values);
}

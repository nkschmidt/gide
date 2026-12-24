import { SafeToolError } from './tool-errors';
/** Artifact providers own their format and validation; the engine retains identity and revision. */
export interface WorkflowArtifactSource { read(project: string, path: string): Promise<{ path: string; digest: string }>; }
export const noWorkflowArtifacts: WorkflowArtifactSource = { read: async () => { throw new SafeToolError('No workflow artifact provider is installed.'); } };

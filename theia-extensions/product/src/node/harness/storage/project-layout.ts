import { basename } from 'path';
import { readProjectText } from './project-files';
export async function projectIdentity(project: string): Promise<{ name: string; description: string }> {
    const workspace = JSON.parse(await readProjectText(project, [], 'project.theia-workspace') || '{}');
    return { name: typeof workspace.governedProject?.name === 'string' ? workspace.governedProject.name : basename(project), description: typeof workspace.governedProject?.description === 'string' ? workspace.governedProject.description : '' };
}

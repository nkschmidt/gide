import { createHash } from 'crypto';
import { validateDockerHostPaths } from './docker-host-paths';
import { composeCommand } from './docker-compose-command';
import { prepareComposeConfig } from './docker-compose-inputs';

export interface DockerCommandInputPlan {
    arguments: string[]; environment: NodeJS.ProcessEnv; identity: string;
    inputs: { path: string; digest: string | null }[];
}
/** Installed Docker adapters bind actual inputs before the ordinary policy/execution pipeline. */
export interface DockerCommandInputs {
    prepare(root: string, argv: string[], environment: NodeJS.ProcessEnv, signal: AbortSignal): Promise<DockerCommandInputPlan>;
}
export class RepositoryDockerCommandInputs implements DockerCommandInputs {
    async prepare(root: string, argv: string[], environment: NodeJS.ProcessEnv, signal: AbortSignal): Promise<DockerCommandInputPlan> {
        signal.throwIfAborted();
        if (composeCommand(argv)?.supported) {
            const plan = await prepareComposeConfig(root, argv, environment, signal);
            return { ...plan, identity: createHash('sha256').update(JSON.stringify(plan)).digest('hex') };
        }
        await validateDockerHostPaths(root, argv);
        const plan = { arguments: argv, environment, inputs: [] };
        return { ...plan, identity: createHash('sha256').update(JSON.stringify(plan)).digest('hex') };
    }
}

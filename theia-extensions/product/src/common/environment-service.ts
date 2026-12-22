export interface EnvironmentVariable { name: string; description: string; secret: boolean; value?: string; configured?: boolean; }
export interface EnvironmentProfile { id: string; name: string; description: string; revision: string; variables: EnvironmentVariable[]; }
export interface EnvironmentInput { id?: string; name: string; description: string; variables: EnvironmentVariable[]; }
export interface EnvironmentSnapshot { id: string; name: string; revision: string; variables: string[]; hasSecrets: boolean; }
export const EnvironmentService = Symbol('EnvironmentService');
export const EnvironmentServicePath = '/services/environments';
export interface EnvironmentService {
    list(project: string): Promise<EnvironmentProfile[]>;
    save(project: string, value: EnvironmentInput, expectedRevision: string | null): Promise<EnvironmentProfile>;
    remove(project: string, id: string, expectedRevision: string): Promise<void>;
    secretStoreStatus(): Promise<{ available: boolean; message: string }>;
}

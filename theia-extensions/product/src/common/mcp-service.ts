import { AccessDecision } from './tool-policy';
export type McpAuthKind = 'none' | 'basic' | 'bearer' | 'api-key' | 'oauth';
export interface McpConnectionInput {
    id?: string; name: string; description: string; enabled: boolean;
    transport: 'http' | 'stdio'; url: string; program: string; args: string[];
    auth: McpAuthKind; username: string; header: string; clientId: string; scopes: string;
    credential?: string; environment?: Record<string, string>;
    defaultDecision: AccessDecision; policies: Record<string, AccessDecision>;
}
export interface McpConnection extends Omit<McpConnectionInput, 'credential' | 'environment'> {
    id: string; revision: string; credentialConfigured: boolean; environmentNames: string[];
    status: 'not-connected' | 'ready' | 'authentication-required' | 'error'; message?: string; toolCount?: number;
}
export interface McpTool { name: string; description: string; inputSchema: Record<string, unknown>; }
export const McpService = Symbol('McpService');
export const McpServicePath = '/services/project-mcp';
export interface McpService {
    list(project: string): Promise<McpConnection[]>;
    save(project: string, value: McpConnectionInput, expectedRevision: string | null): Promise<McpConnection>;
    remove(project: string, id: string, expectedRevision: string): Promise<void>;
    connect(project: string, id: string): Promise<{ authorizationUrl?: string; message: string }>;
    disconnect(project: string, id: string): Promise<void>;
    tools(project: string, id: string): Promise<McpTool[]>;
}

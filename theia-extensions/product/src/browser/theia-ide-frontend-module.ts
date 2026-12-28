import { ProjectDocumentService, ProjectDocumentServicePath } from '../common/project-document-service';
import { ProjectDocumentWidget, ProjectDocumentOpenHandler, ProjectDocumentOptions } from './project-document-widget';
import { OpenHandler } from '@theia/core/lib/browser/opener-service';
import { ConversationService,ConversationServicePath } from '../common/conversation-service';
import { TelegramService,TelegramServicePath } from '../common/telegram-service';
import { ScheduleService, ScheduleServicePath } from '../common/schedule-service';
import { VoiceSettings } from './speech/voice-settings';
import { SpeechSetup } from './speech/speech-setup';
import { SpeechService, SpeechServicePath } from '../common/speech-service';
import { McpService, McpServicePath } from '../common/mcp-service';
import { SettingsWidget } from './settings-widget';
import { EnvironmentsSettingsSection } from './environments-settings-section';
import { EnvironmentService, EnvironmentServicePath } from '../common/environment-service';
import { FileNavigatorFilter } from '@theia/navigator/lib/browser/navigator-filter';
import { ProjectExplorerFilter } from './project-explorer-filter';
import { ModelConnectionService, ModelConnectionServicePath } from '../common/model-connection';
import { ProjectRepositoriesWidget } from './project-repositories-widget';
import { WorkspaceCommandContribution } from '@theia/workspace/lib/browser/workspace-commands';
import { ProjectWorkspaceCommands } from './project-workspace-commands';
/********************************************************************************
 * Copyright (C) 2020 TypeFox, EclipseSource and others.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

import '../../src/browser/style/index.css';

import { FrontendApplicationContribution, WidgetFactory } from '@theia/core/lib/browser';
import { CommandContribution } from '@theia/core/lib/common/command';
import { ContainerModule } from '@theia/core/shared/inversify';
import { MenuContribution } from '@theia/core/lib/common/menu';
import { LocalModelStatusContribution } from './local-model-status';
import { TheiaIDEContribution } from './theia-ide-contribution';
import { GovernanceWidget } from './governance-widget';
import { ProjectChatWidget } from './project-chat-widget';
import { ProjectContextWidget } from './project-context-widget';
import { WorkflowWidget } from './workflow-widget';
import { ToolsSettingsSection } from './tools-settings-section';
import { ProjectToolService, ProjectToolServicePath } from '../common/project-tool-service';
import { WorkflowService, WorkflowServicePath } from '../common/workflow-service';
import { WebSocketConnectionProvider } from '@theia/core/lib/browser/messaging/ws-connection-provider';
import { ProjectService, ProjectServicePath } from '../common/project-service';
import { TaskService, TaskServicePath } from '../common/task-service';
import { WorkspaceDeleteHandler } from '@theia/workspace/lib/browser/workspace-delete-handler';
import { ProjectDeleteHandler } from './project-delete-handler';

export default new ContainerModule((bind, _unbind, _isBound, rebind) => {
    rebind(FileNavigatorFilter).to(ProjectExplorerFilter).inSingletonScope();
    rebind(WorkspaceCommandContribution).to(ProjectWorkspaceCommands).inSingletonScope();
    rebind(WorkspaceDeleteHandler).to(ProjectDeleteHandler).inSingletonScope();

    bind(VoiceSettings).toSelf();
    bind(SpeechService).toDynamicValue(context => WebSocketConnectionProvider.createProxy(context.container, SpeechServicePath)).inSingletonScope();
    bind(SpeechSetup).toSelf().inSingletonScope();
    bind(FrontendApplicationContribution).toService(SpeechSetup);
    bind(CommandContribution).toDynamicValue(context => ({ registerCommands: (commands: import('@theia/core/lib/common/command').CommandRegistry) => commands.registerCommand({ id: 'governed-ide:speech-settings', label: 'Voice dictation settings' }, { execute: () => context.container.get(SpeechSetup).openSettings() }) }));
    bind(TheiaIDEContribution).toSelf().inSingletonScope();
    bind(LocalModelStatusContribution).toSelf().inSingletonScope();
    bind(FrontendApplicationContribution).toService(LocalModelStatusContribution);
    bind(CommandContribution).toService(LocalModelStatusContribution);
    bind(GovernanceWidget).toSelf();
    bind(ProjectChatWidget).toSelf();
    bind(ProjectDocumentService).toDynamicValue(context => WebSocketConnectionProvider.createProxy(context.container, ProjectDocumentServicePath)).inSingletonScope();
    bind(ProjectDocumentWidget).toSelf();
    bind(ProjectDocumentOpenHandler).toSelf().inSingletonScope();
    bind(OpenHandler).toService(ProjectDocumentOpenHandler);
    bind(WidgetFactory).toDynamicValue(context => ({ id: ProjectDocumentWidget.ID, createWidget: (options: ProjectDocumentOptions) => { const widget = context.container.get(ProjectDocumentWidget); widget.configure(options); return widget; } })).inSingletonScope();
    bind(ProjectContextWidget).toSelf();
    bind(ProjectRepositoriesWidget).toSelf();
    bind(WidgetFactory).toDynamicValue(context => ({ id: ProjectRepositoriesWidget.ID, createWidget: () => context.container.get(ProjectRepositoriesWidget) })).inSingletonScope();
    bind(WorkflowWidget).toSelf();
    bind(McpService).toDynamicValue(context => WebSocketConnectionProvider.createProxy(context.container, McpServicePath)).inSingletonScope();
    bind(SettingsWidget).toSelf();
    bind(WidgetFactory).toDynamicValue(context => ({ id: SettingsWidget.ID, createWidget: () => context.container.get(SettingsWidget) })).inSingletonScope();
    bind(EnvironmentsSettingsSection).toSelf();
    bind(EnvironmentService).toDynamicValue(context => WebSocketConnectionProvider.createProxy(context.container, EnvironmentServicePath)).inSingletonScope();
    bind(ToolsSettingsSection).toSelf();
    bind(ProjectToolService).toDynamicValue(context => WebSocketConnectionProvider.createProxy(context.container, ProjectToolServicePath)).inSingletonScope();
    bind(WorkflowService).toDynamicValue(context => WebSocketConnectionProvider.createProxy(context.container, WorkflowServicePath)).inSingletonScope();
    bind(WidgetFactory).toDynamicValue(context => ({ id: WorkflowWidget.ID, createWidget: () => context.container.get<WorkflowWidget>(WorkflowWidget) })).inSingletonScope();
    bind(WidgetFactory).toDynamicValue(context => ({ id: ProjectContextWidget.ID, createWidget: () => context.container.get<ProjectContextWidget>(ProjectContextWidget) })).inSingletonScope();
    bind(WidgetFactory).toDynamicValue(context => ({
        id: ProjectChatWidget.ID,
        createWidget: () => context.container.get<ProjectChatWidget>(ProjectChatWidget),
    })).inSingletonScope();
    bind(ProjectService).toDynamicValue(ctx => WebSocketConnectionProvider.createProxy(ctx.container, ProjectServicePath)).inSingletonScope();
    bind(ModelConnectionService).toDynamicValue(ctx => WebSocketConnectionProvider.createProxy(ctx.container, ModelConnectionServicePath)).inSingletonScope();
    bind(ScheduleService).toDynamicValue(ctx => WebSocketConnectionProvider.createProxy(ctx.container, ScheduleServicePath)).inSingletonScope();
    bind(ConversationService).toDynamicValue(ctx=>WebSocketConnectionProvider.createProxy(ctx.container,ConversationServicePath)).inSingletonScope();
    bind(TelegramService).toDynamicValue(ctx=>WebSocketConnectionProvider.createProxy(ctx.container,TelegramServicePath)).inSingletonScope();
    bind(TaskService).toDynamicValue(ctx => WebSocketConnectionProvider.createProxy(ctx.container, TaskServicePath)).inSingletonScope();
    bind(WidgetFactory).toDynamicValue(context => ({
        id: GovernanceWidget.ID,
        createWidget: () => context.container.get<GovernanceWidget>(GovernanceWidget),
    })).inSingletonScope();
    [CommandContribution, MenuContribution, FrontendApplicationContribution].forEach(serviceIdentifier =>
        bind(serviceIdentifier).toService(TheiaIDEContribution)
    );
});

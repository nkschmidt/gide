import { TelegramService } from '../common/telegram-service';
import { TelegramSettingsPanel } from './telegram-settings';
import { VoiceSettings } from './speech/voice-settings';
import { ToolsSettingsSection } from './tools-settings-section';
import { EnvironmentsSettingsSection } from './environments-settings-section';
import { SettingsSectionId } from './settings-section';
import { Message } from '@theia/core/lib/browser/widgets/widget';
import { McpService } from '../common/mcp-service';
import { McpSettings } from './mcp-settings';
import * as React from '@theia/core/shared/react';
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import { ReactWidget } from '@theia/core/lib/browser/widgets/react-widget';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { WindowService } from '@theia/core/lib/browser/window/window-service';
import { CommandService } from '@theia/core/lib/common/command';
import { ProjectService } from '../common/project-service';
import { ModelConnectionService } from '../common/model-connection';
import { ModelSetup } from './model-setup';
import { BackLink } from './back-link';
@injectable()
export class SettingsWidget extends ReactWidget {
    static readonly ID = 'governed-ide:settings';
    @inject(TelegramService) protected readonly telegram:TelegramService;
    @inject(McpService) protected readonly mcp: McpService;
    private section: SettingsSectionId = 'model';
    @inject(VoiceSettings) protected readonly voice: VoiceSettings;
    @inject(ToolsSettingsSection) protected readonly tools: ToolsSettingsSection;
    @inject(EnvironmentsSettingsSection) protected readonly environments: EnvironmentsSettingsSection;
    @postConstruct() protected initializeSections(): void { for(const section of [this.tools,this.environments,this.voice]){this.toDispose.push(section.onDidChange(()=>this.update()));this.toDispose.push(section);} }
    private controller() { return [this.tools,this.environments,this.voice].find(section=>section.id===this.section); }
    async selectSection(id: SettingsSectionId): Promise<void> { if(id===this.section)return;const current=this.controller();if(current&&!await current.canLeave())return;this.section=id;this.controller()?.activate();this.update(); }
    protected override onCloseRequest(message: Message): void { void (this.controller()?.canLeave() || Promise.resolve(true)).then(allowed=>{if(allowed)super.onCloseRequest(message);}); }
    @inject(WorkspaceService) protected readonly workspace: WorkspaceService;
    @inject(WindowService) protected readonly windows: WindowService;
    @inject(CommandService) protected readonly commands: CommandService;
    @inject(ProjectService) protected readonly projects: ProjectService;
    @inject(ModelConnectionService) protected readonly connections: ModelConnectionService;
    constructor() { super(); this.id = SettingsWidget.ID; this.title.label = 'Settings'; this.title.closable = true; this.addClass('project-context-widget'); this.update(); }
    protected render(): React.ReactNode {
        const projectPath = this.workspace.workspace?.resource.parent.path.toString();
        return <div className="project-context-root"><div className="project-page"><BackLink destination="Workbench" onClick={() => void this.commands.executeCommand('governed-ide:open-chat')} />
            <header className="context-page-header"><div><h1>Project settings</h1><p>Model, tools, environments, voice, Telegram and MCP connections.</p></div></header>
            <nav className="settings-navigation" aria-label="Settings sections">{([{id:'model',label:'Model'},{id:'mcp',label:'MCP connections'},{id:'telegram',label:'Telegram'},this.tools,this.environments,this.voice] as {id:SettingsSectionId;label:string}[]).map(section=><button key={section.id} disabled={this.controller()?.isBusy} aria-pressed={this.section===section.id} className={this.section===section.id?'active':''} onClick={()=>void this.selectSection(section.id)}>{section.label}</button>)}</nav>
            <div hidden={this.section!=='model'} className="settings-panel"><div className="project-form">{projectPath && <ModelSetup projectPath={projectPath} projects={this.projects} connections={this.connections} openExternal={url => this.windows.openNewWindow(url, { external: true })} onSaved={() => undefined} />}</div></div>
            <div hidden={this.section!=='mcp'} className="settings-panel">{projectPath && <McpSettings project={projectPath} service={this.mcp} openExternal={url => this.windows.openNewWindow(url, { external: true })} />}</div>
            <div hidden={this.section!=='telegram'} className="settings-panel">{projectPath&&<TelegramSettingsPanel key={projectPath} project={projectPath} service={this.telegram}/>}</div>
            {this.controller() && <div className="settings-panel" key={this.section}>{this.controller()!.render()}</div>}
        </div></div>;
    }
}

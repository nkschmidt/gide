import { ModelSetup } from './model-setup';
import { ModelConnectionService } from '../common/model-connection';
import { BackLink } from './back-link';
import { ConnectedRepositoryList, RepositoryConnectForm } from './repository-connect-form';
import { Message } from '@theia/core/lib/browser/widgets/widget';
import * as React from '@theia/core/shared/react';
import { injectable, inject, postConstruct } from '@theia/core/shared/inversify';
import { ReactWidget } from '@theia/core/lib/browser/widgets/react-widget';
import { ConnectedRepository, ProjectService, RecentProject } from '../common/project-service';
import { FileService } from '@theia/filesystem/lib/browser/file-service';
import { FileDialogService } from '@theia/filesystem/lib/browser/file-dialog/file-dialog-service';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import URI from '@theia/core/lib/common/uri';
import { WindowService } from '@theia/core/lib/browser/window/window-service';

@injectable()
export class GovernanceWidget extends ReactWidget {
    static readonly ID = 'governed-ide:new-project'; static readonly LABEL = 'Project';
    @inject(ProjectService) protected readonly projects: ProjectService;
    @inject(FileService) protected readonly files: FileService;
    @inject(FileDialogService) protected readonly dialogs: FileDialogService;
    @inject(WorkspaceService) protected readonly workspace: WorkspaceService;
    @inject(WindowService) protected readonly windows: WindowService;
    protected async openProject(project: RecentProject): Promise<void> {
        try { const path = await this.projects.openProject(project); await this.workspace.openWorkspace(new URI(path).withScheme('file'), { preserveWindow: true }); this.finishAndClose(); }
        catch (error) { this.status = error instanceof Error ? error.message : 'Could not open project.'; this.update(); }
    }
    protected view: 'home' | 'create' | 'repositories' | 'models' = 'home';
    @inject(ModelConnectionService) protected readonly connections: ModelConnectionService;
    protected showModels(): void { this.view = 'models'; this.status = ''; this.update(); }
    protected name = ''; protected description = ''; protected parentDirectory = '';
    protected current?: RecentProject; protected recent: RecentProject[] = []; protected status = '';
    protected connectedRepositories: ConnectedRepository[] = [];
    protected async removeRepository(id: string): Promise<void> {
        if (!this.current || this.busy) return;
        this.busy = true; this.status = ''; this.update();
        try { await this.projects.removeRepository(this.current.path, id); this.connectedRepositories = await this.projects.listRepositories(this.current.path); }
        catch { this.status = 'Could not disconnect the repository. Please try again.'; }
        finally { this.busy = false; this.update(); }
    }
    protected busy = false;
    constructor() { super(); this.id = GovernanceWidget.ID; this.title.label = GovernanceWidget.LABEL; this.title.closable = false; this.addClass('governance-widget'); this.update(); }
    private projectOpened = false;
    protected finishAndClose(): void { this.projectOpened = true; this.title.closable = true; this.close(); }
    protected override onCloseRequest(message: Message): void {
        if (this.projectOpened) super.onCloseRequest(message);
    }
    @postConstruct() protected initializeProjects(): void {
        this.toDispose.push(this.workspace.onWorkspaceLocationChanged(workspace => {
            if (workspace?.resource.path.base === 'project.theia-workspace') this.finishAndClose();
        }));
        void this.refresh();
    }
    protected async refresh(): Promise<void> { this.recent = await this.projects.listRecent(); this.update(); }
    protected set(field: 'name' | 'description' | 'parentDirectory', value: string): void {
        this[field] = value; this.status = ''; this.update();
    }
    protected async create(): Promise<void> {
        try {
            this.current = await this.projects.createProject({ name: this.name, description: this.description, parentDirectory: this.parentDirectory });
            this.connectedRepositories = [];
           
            this.status = '';
            this.view = 'repositories';
            await this.refresh();
        } catch (error) {
            this.status = error instanceof Error ? error.message : 'Could not create project.';
            this.update();
        }
    }
    protected render(): React.ReactNode { return <div className="governance-root project-setup-root"><div className="project-page"><header className="governance-header"><div>
        {this.view !== 'home' && <nav className="project-navigation" aria-label="Project navigation"><BackLink destination={this.view === 'models' ? 'Repositories' : 'Projects'}
            onClick={() => { this.view = this.view === 'models' ? 'repositories' : 'home'; this.status = ''; this.update(); }} /></nav>}
        <strong>{this.view === 'home' ? 'Welcome' : this.view === 'create' ? 'Create a project' : this.view === 'models' ? 'Connect a model' : 'Connect repositories'}</strong><span>{this.view === 'home' ? 'Open a recent project or create a new one.' : this.view === 'create' ? 'Project context stays separate from code repositories.' : this.view === 'models' ? 'Choose the model connection for new tasks.' : 'Repositories stay in their existing folders, or are cloned into the project.'}</span></div></header>{this.view === 'home' ? this.home() : this.view === 'create' ? this.createForm() : this.view === 'models' ? this.modelSetup() : this.repositories()}</div></div>; }
    protected home(): React.ReactNode { return <div className="governance-body project-form"><button className="primary-setup" onClick={() => { this.view = 'create'; this.update(); }}>Create project</button><section className="recent-projects"><h3>RECENT PROJECTS</h3>{this.recent.length ? this.recent.map(project => <button key={project.path} className="recent-project" onClick={() => void this.openProject(project)}><strong>{project.name}</strong><small>{project.description || project.path}</small></button>) : <p>No recent projects yet.</p>}</section>{this.message()}</div>; }
    protected async browseProjectFolder(): Promise<void> {
        const path = this.parentDirectory.trim();
        const initial = path ? await this.files.resolve(URI.fromFilePath(path)).catch(() => undefined) : undefined;
        try {
            const folder = await this.dialogs.showOpenDialog({
                title: 'Select projects folder', canSelectFiles: false, canSelectFolders: true, canSelectMany: false
            }, initial?.isDirectory ? initial : undefined);
            if (folder) this.set('parentDirectory', folder.path.toString());
        } catch (error) {
            this.status = error instanceof Error ? error.message : 'Could not browse folders.';
            this.update();
        }
    }

    protected createForm(): React.ReactNode {
        return <div className="governance-body project-form project-form-stack">
            <label>Project name<input autoFocus value={this.name} placeholder="for example, payments-platform" onChange={e => this.set('name', e.currentTarget.value)} /></label>
            <label>Short description <em>optional</em><textarea rows={3} value={this.description} placeholder="What product or team is this for?" onChange={e => this.set('description', e.currentTarget.value)} /></label>
            <div className="project-form-field"><label htmlFor="project-parent-folder">Projects folder</label>
            <div className="folder-input">
                <input id="project-parent-folder" value={this.parentDirectory} onChange={e => this.set('parentDirectory', e.currentTarget.value)} />
                <button type="button" onClick={() => void this.browseProjectFolder()}>Browse…</button>
            </div>
            <p className="form-hint">A folder named after the project will be created here.</p></div>
            {this.message()}
            <button className="primary-setup" onClick={() => void this.create()}>Create project</button>
        </div>;
    }
    protected repositories(): React.ReactNode {
        return <div className="governance-body project-form">
            {this.connectedRepositories.length > 0 && <ConnectedRepositoryList repositories={this.connectedRepositories} busy={this.busy} onRemove={id => void this.removeRepository(id)} />}
            {this.current && <RepositoryConnectForm projectPath={this.current.path} projects={this.projects} dialogs={this.dialogs}
                repositories={this.connectedRepositories} busy={this.busy} onBusy={busy => { this.busy = busy; this.update(); }}
                onConnected={async () => { this.connectedRepositories = await this.projects.listRepositories(this.current!.path); this.update(); }} />}
            {this.message()}
            <button className="project-finish" disabled={this.busy} onClick={() => this.showModels()}>Next: connect a model →</button>
        </div>;
    }
    protected message(): React.ReactNode { return this.status ? <div className="form-error">{this.status}</div> : undefined; }
    protected modelSetup(): React.ReactNode {
        return this.current ? <div className="governance-body project-form models-form"><ModelSetup projectPath={this.current.path} projects={this.projects} connections={this.connections}
            openExternal={url => this.windows.openNewWindow(url, { external: true })} onSaved={() => void this.openProject(this.current!)} actionLabel="Open project" /></div> : null;
    }
}

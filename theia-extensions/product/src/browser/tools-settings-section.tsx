import { EnvironmentService, EnvironmentProfile } from '../common/environment-service';
import { BackLink } from './back-link';
import { ConnectedRepository, ProjectService } from '../common/project-service';
import { methodTool } from '../common/tool-methods';
import * as React from '@theia/core/shared/react';
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import { SettingsSectionController } from './settings-section';
import { ConfirmDialog } from '@theia/core/lib/browser/dialogs';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { OpenerService, open } from '@theia/core/lib/browser';
import URI from '@theia/core/lib/common/uri';
import { ProjectToolService, ToolPlan, SavedTool, ToolProblem, ImplementationChoice } from '../common/project-tool-service';
import { ToolEditor, ToolRunReview, emptyProjectTool } from './tool-editor';
@injectable()
export class ToolsSettingsSection extends SettingsSectionController {
    readonly id = 'tools' as const;
    readonly label = 'Tools';
    @inject(EnvironmentService) protected readonly environments: EnvironmentService;
    @inject(ProjectService) protected readonly projects: ProjectService;
    @inject(ProjectToolService) protected readonly tools: ProjectToolService;
    @inject(WorkspaceService) protected readonly workspace: WorkspaceService;
    @inject(OpenerService) protected readonly opener: OpenerService;
    protected project = ''; protected items: SavedTool[] = []; protected unavailable: ToolProblem[] = []; protected implementations: ImplementationChoice[] = [];
    protected errors: string[] = []; protected error = ''; protected busy = false; protected dirty = false; protected query = ''; protected filter = 'all';
    protected policyScope: 'project' | 'ide' = 'project'; protected catalogDirectory = '';
    protected selected?: SavedTool; protected problem?: ToolProblem; protected creating = false; protected plan?: ToolPlan;
    protected runTarget?: { environment?: string; environments?: EnvironmentProfile[]; method?: string; repository: string; choices: ConnectedRepository[]; input?: string };
    private page = '';
    @postConstruct() protected initialize(): void {
        this.project = this.workspace.workspace?.resource.parent.path.toString() || ''; void this.perform(() => this.reload());
        const beforeUnload = (event: BeforeUnloadEvent) => { if (this.dirty) { event.preventDefault(); event.returnValue = ''; } }; window.addEventListener('beforeunload', beforeUnload); this.toDispose.push({ dispose: () => window.removeEventListener('beforeunload', beforeUnload) });
    }
    override get isBusy(): boolean { return this.busy; }
    override async canLeave(): Promise<boolean> { if(this.busy)return false; return this.discard(); }
    override activate(): void { if (this.project && !this.dirty && !this.busy && !this.selected && !this.creating) void this.perform(() => this.reload()); }
    protected async discard(): Promise<boolean> { if (!this.dirty) return true; const result = await new ConfirmDialog({ title: 'Unsaved tool', msg: 'Discard the unsaved manifest changes?', ok: 'Discard changes', cancel: 'Keep editing' }).open(); if (result) this.dirty = false; return !!result; }
    protected async back(): Promise<void> { if (!await this.discard()) return; this.selected = undefined; this.problem = undefined; this.creating = false; this.plan = undefined; this.runTarget = undefined; await this.perform(() => this.reload()); }
    protected async perform(action: () => Promise<void>): Promise<void> { if (this.busy) return; this.busy = true; this.error = ''; this.update(); try { await action(); } catch (error) { this.error = error instanceof Error ? error.message : 'Operation failed.'; } finally { this.busy = false; this.update(); } }
    protected async reload(): Promise<void> { const result = await this.tools.list(this.project); this.items = result.tools; this.unavailable = result.unavailable; this.implementations = result.implementations; this.catalogDirectory = result.directory; this.errors = result.errors; this.update(); }
    protected reviewRun(method?: string): void {
        void this.perform(async () => {
            if (!this.selected || this.dirty) throw new Error('Save changes before reviewing a run.');
            const selected = method ? methodTool(this.selected, method) : this.selected;
            this.plan = undefined;
            if (['local-process', 'typescript-handler'].includes(selected.tool.implementation.executor)) {
                const choices = await this.projects.listRepositories(this.project);
                this.runTarget = { environments: (await this.environments.list(this.project)), method, repository: choices.length === 1 ? choices[0].id : '', choices, ...(selected.tool.implementation.executor === 'typescript-handler' ? { input: '{}' } : {}) };
            } else {
                this.runTarget = undefined;
                this.plan = await this.tools.plan(this.project, selected.tool.id, method);
            }
        });
    }
    protected reviewSelectedRepository(): void {
        const target = this.runTarget;
        if (!target?.repository || !this.selected || this.dirty) return;
        void this.perform(async () => {
            this.plan = await this.tools.plan(this.project, this.selected!.tool.id, target.method, { repository: target.repository, ...(target.input !== undefined ? { input: JSON.parse(target.input) } : {}) }, target.environment);
            this.runTarget = undefined;
        });
    }
    protected json(id: string): void { void open(this.opener, new URI(this.catalogDirectory).withScheme('file').resolve(`${id}.json`)).catch(error => { this.error = String(error); this.update(); }); }
    render(): React.ReactNode {
        const detail = !!this.selected || this.creating || !!this.problem;
        const page = this.selected?.tool.id || this.problem?.id || (this.creating ? 'new' : 'catalog');
        return <div className="tools-page settings-section" ref={element => { if (element && page !== this.page) { element.closest('.project-context-widget')?.scrollTo({top:0}); this.page = page; } }}>
            {detail && <BackLink destination="Tools" disabled={this.busy} onClick={() => void this.back()} />}
            <header><div><h2>{this.selected?.tool.name || this.problem?.name || (this.creating ? 'New tool' : 'Tools')}</h2><p>{this.selected?.origin === 'builtin' ? this.selected.tool.description : detail ? 'IDE-wide definition with inherited, project-specific access rules.' : 'Tools installed in this IDE, available across projects.'}</p></div>{!detail && <button className="theia-button" disabled={this.busy} onClick={() => { this.creating = true; this.policyScope = 'project'; this.dirty = false; this.update(); }}>New tool</button>}{this.selected && this.selected.origin !== 'builtin' && <button className="theia-button secondary" disabled={this.busy || this.dirty} onClick={() => this.json(this.selected!.tool.id)}>Open JSON</button>}</header>
            {this.error && <p className="chat-runtime-error" role="alert">{this.error}</p>}{this.errors.map(error => <p className="chat-runtime-error" key={error}>{error}</p>)}
            {this.problem ? <section><p className="chat-runtime-error" role="alert">Unavailable · {this.problem.error}</p><p>The manifest is preserved. Restore a compatible installed handler or correct its JSON; no code is downloaded automatically.</p><button className="theia-button secondary" onClick={() => this.json(this.problem!.id)}>Open manifest JSON</button></section> : detail ? <>
                <span className="tool-origin">{this.selected?.origin === 'builtin' ? 'Built-in' : 'Installed in IDE'}</span>
                <p className="tool-muted">Tool definitions are shared across projects. Access rules below apply to the selected scope.</p>
                {this.selected?.policyReviewRequired && <p className="chat-runtime-error" role="alert">These project overrides refer to retired method categories. Execution is blocked until you review the rules or choose Use IDE defaults.</p>}
                {this.selected && <div className="tool-editor"><label>Access rule scope<select aria-label="Access rule scope" disabled={this.busy} value={this.policyScope} onChange={event => { const scope = event.currentTarget.value as 'project' | 'ide'; void this.discard().then(discard => { if (discard) { this.policyScope = scope; this.update(); } }); }}><option value="project">This project · inherit IDE defaults</option><option value="ide">IDE defaults · all inheriting projects</option></select></label>
                {this.policyScope === 'project' && (Object.keys(this.selected.policyOverrides || {}).length > 0 || Object.keys(this.selected.riskOverrides || {}).length > 0) && <button className="theia-button secondary" disabled={this.busy} onClick={() => void this.discard().then(discard => { if (!discard) return; return this.perform(async () => { this.selected = await this.tools.resetPolicy(this.project, this.selected!.tool.id, this.selected!.revision); this.dirty = false; this.plan = undefined; await this.reload(); }); })}>Use IDE defaults</button>}</div>}
                <ToolEditor key={this.selected ? `${this.selected.tool.id}:${this.selected.revision}:${this.policyScope}` : 'new'} tool={this.selected ? { ...this.selected.tool, minimumRisk: this.policyScope === 'ide' ? this.selected.defaultMinimumRisk : this.selected.tool.minimumRisk, policy: this.policyScope === 'ide' ? this.selected.defaultPolicy || this.selected.tool.policy : this.selected.tool.policy } : emptyProjectTool()} inheritedPolicy={this.policyScope === 'project' ? this.selected?.defaultPolicy : undefined} policyOverrides={this.selected?.policyOverrides} inheritedRisk={this.policyScope === 'project' ? this.selected?.defaultMinimumRisk : undefined} riskOverrides={this.selected?.riskOverrides} implementations={this.implementations} editing={!!this.selected} builtin={this.selected?.origin === 'builtin'} busy={this.busy} onReview={this.selected ? method => this.reviewRun(method) : undefined} onDirty={() => { this.dirty = true; }} onSave={tool => void this.perform(async () => { this.selected = await this.tools.save(this.project, tool, this.selected?.revision || null, this.policyScope); this.creating = false; this.dirty = false; this.plan = undefined; this.runTarget = undefined; await this.reload(); })} />
                {this.selected && !['handler','methods'].includes(this.selected.tool.implementation.executor) && <div className="tool-buttons"><button className="theia-button secondary" disabled={this.busy || this.dirty} onClick={() => this.reviewRun()}>Review run</button></div>}
                {this.selected?.tool.implementation.executor === 'handler' && <p className="tool-muted">Invoke this handler through chat with its declared input parameters.</p>}
                {this.runTarget && <section className="tool-review-card tool-editor" aria-label="Choose run repository">
                    <strong>Run in a repository</strong>
                    {this.runTarget.choices.length ? <label>Repository<select value={this.runTarget.repository} disabled={this.busy} onChange={event => { this.runTarget!.repository = event.currentTarget.value; this.update(); }}><option value="">Choose a connected repository</option>{this.runTarget.choices.map(repository => <option key={repository.id} value={repository.id}>{repository.id}</option>)}</select></label> : <p>No repositories are connected to this project.</p>}
                    {!!this.runTarget.environments?.length && <label>Environment<select aria-label="Run environment" value={this.runTarget.environment || ''} disabled={this.busy} onChange={event => { this.runTarget!.environment = event.currentTarget.value; this.update(); }}><option value="">Choose an environment</option>{this.runTarget.environments.map(profile => <option key={profile.id} value={profile.id}>{profile.name}</option>)}</select></label>}
                    {this.runTarget.input !== undefined && <label>Handler input · JSON<textarea aria-label="Run handler input" rows={5} value={this.runTarget.input} disabled={this.busy} onChange={event => { this.runTarget!.input = event.currentTarget.value; this.update(); }} /></label>}
                    <div className="tool-buttons"><button className="theia-button" disabled={this.busy || this.dirty || !this.runTarget.repository || !!this.runTarget.environments?.length && !this.runTarget.environment} onClick={() => this.reviewSelectedRepository()}>Review run</button><button className="theia-button secondary" onClick={() => { this.runTarget = undefined; this.update(); }}>Cancel</button></div>
                </section>}
                {this.plan && <section className="tool-review-card"><ToolRunReview plan={this.plan} share={false} /><div className="tool-buttons"><button className="theia-button" disabled={this.busy || this.dirty} onClick={() => void this.perform(async () => { await this.tools.start(this.plan!); this.plan = undefined; await this.reload(); })}>Allow this run</button><button className="theia-button secondary" onClick={() => { this.plan = undefined; this.update(); }}>Cancel</button></div></section>}
            </> : <>
                <div className="tool-catalog-controls"><input className="theia-input" type="search" aria-label="Find a tool" placeholder="Find a tool…" value={this.query} onChange={event => { this.query = event.currentTarget.value; this.update(); }} /><div>{['all', 'builtin', 'ide'].map(filter => <button key={filter} aria-pressed={this.filter === filter} onClick={() => { this.filter = filter; this.update(); }}>{({ all: 'All', builtin: 'Built-in', ide: 'Installed' })[filter]}</button>)}</div><button className="theia-button secondary" disabled={this.busy} onClick={() => void this.perform(() => this.reload())}>Refresh</button></div>
                {this.items.filter(item => (this.filter === 'all' || item.origin === this.filter) && `${item.tool.name} ${item.functionName} ${item.tool.description}`.toLowerCase().includes(this.query.toLowerCase())).map(item => <button className="tool-catalog-item" key={item.tool.id} onClick={() => { this.selected = item; this.policyScope = 'project'; this.dirty = false; this.update(); }}><span><strong>{item.tool.name}</strong><small>{item.tool.description.split('. ')[0].slice(0, 160)}</small><code>{item.functionName}{item.methods ? ` · ${item.methods.length} methods` : ''}</code></span><span className="tool-catalog-kind">{item.origin === 'builtin' ? 'Built-in' : 'Installed'}<span aria-hidden="true"> ›</span></span></button>)}
                {this.unavailable.filter(item => `${item.id} ${item.name}`.toLowerCase().includes(this.query.toLowerCase())).map(item => <button className="tool-catalog-item" key={item.id} onClick={() => { this.problem = item; this.update(); }}><span><strong>{item.name}</strong><small>{item.error}</small></span><span>Unavailable ›</span></button>)}
                <p className="tool-storage-note">Definitions and default policies are stored once in the IDE. Each project stores only its policy overrides. Built-ins use installed handlers; custom tools are shared across projects. Saving never executes a tool.</p>
            </>}
        </div>;
    }
}

import { BackLink } from './back-link';
import * as React from '@theia/core/shared/react';
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import { ReactWidget } from '@theia/core/lib/browser/widgets/react-widget';
import { CommandService } from '@theia/core/lib/common/command';
import { OpenerService, open } from '@theia/core/lib/browser';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { TaskService } from '../common/task-service';
import { ContextSelection, ContextResearchProgress, ContextTopicLink, RepositoryContext, ProjectContextIndex } from '../common/project-context';

@injectable()
export class ProjectContextWidget extends ReactWidget {
    static readonly ID = 'governed-ide:project-context';
    @inject(TaskService) protected readonly tasks: TaskService;
    @inject(WorkspaceService) protected readonly workspace: WorkspaceService;
    @inject(CommandService) protected readonly commands: CommandService;
    @inject(OpenerService) protected readonly opener: OpenerService;
    protected projectPath = '';
    protected index?: ProjectContextIndex;
    protected repository?: string;
    protected topic?: string;
    protected topicQuery = '';
    protected selection?: ContextSelection;
    protected generation?: string;
    protected refreshing = false;
    protected starting?: string;
    protected loadingTopic = false;
    protected error = '';
    protected feedback = '';

    constructor() { super(); this.id = ProjectContextWidget.ID; this.title.label = 'Project Context'; this.title.closable = true; this.title.iconClass = 'codicon codicon-book'; this.addClass('project-context-widget'); }
    @postConstruct() protected initialize(): void {
        this.projectPath = this.workspace.workspace?.resource.parent.path.toString() || '';
        void this.refresh(); const interval = setInterval(() => void this.refresh(), 5000);
        this.toDispose.push({ dispose: () => clearInterval(interval) }); this.update();
    }
    protected async refresh(): Promise<void> {
        if (this.refreshing || this.isDisposed) return; this.refreshing = true;
        try {
            const index = await this.tasks.projectContext(this.projectPath); this.index = index;
            this.error = '';
            if (this.feedback.startsWith('Research started') && !index.repositories.some(repo => repo.job && ['running', 'awaiting_approval'].includes(repo.job.state)) && index.repositories.some(repo => repo.job?.state === 'completed' && repo.context)) this.feedback = 'Research complete. Saved context is ready.';
            if (!index.repositories.some(repo => repo.id === this.repository)) this.repository = index.repositories[0]?.id;
            const repo = index.repositories.find(repo => repo.id === this.repository);
            if (repo?.context && this.generation !== repo.context.generation) {
                this.generation = repo.context.generation;
                const topic = repo.context.topics.find(topic => topic.id === this.topic) || repo.context.topics[0];
                if (topic) await this.loadTopic(repo.id, topic.id);
            }
        } catch (error) { this.error = error instanceof Error ? error.message : 'Could not load project context.'; }
        finally { this.refreshing = false; this.update(); }
    }
    protected async loadTopic(repository: string, topic: string): Promise<void> {
        this.repository = repository; this.topic = topic; this.selection = undefined; this.loadingTopic = true; this.update();
        try { const value = await this.tasks.contextTopics(this.projectPath, repository, [topic]); if (this.repository === repository && this.topic === topic) this.selection = value; }
        catch (error) { this.error = error instanceof Error ? error.message : 'Could not load this topic.'; }
        finally { this.loadingTopic = false; this.update(); }
    }
    protected chooseRepository(repository: string): void {
        this.repository = repository; this.topicQuery = ''; this.topic = undefined; this.selection = undefined;
        const repo = this.index?.repositories.find(repo => repo.id === repository); this.generation = repo?.context?.generation;
        if (repo?.context?.topics[0]) void this.loadTopic(repository, repo.context.topics[0].id); this.update();
    }
    protected async analyze(repository: string): Promise<void> {
        this.starting = repository; this.error = ''; this.feedback = ''; this.update();
        try { await this.tasks.analyzeRepository(this.projectPath, repository); this.feedback = `Research started for ${repository}. You can keep working while it runs.`; await this.refresh(); }
        catch (error) { this.error = error instanceof Error ? error.message : 'Could not start research.'; }
        finally { this.starting = undefined; this.update(); }
    }
    protected source(path: string): React.ReactNode {
        return <button className="context-source" key={path} title="Open source file" onClick={() => { const resource = this.workspace.workspace?.resource.parent.resolve(path); if (resource) void open(this.opener, resource); }}>{path}</button>;
    }
    protected renderProgress(value: ContextResearchProgress): React.ReactNode {
        return <section className="context-research-progress" aria-label="Research coverage"><div><strong>Research coverage</strong><span>{value.cards} cards · {value.areas} identified areas</span></div><progress max={Math.max(1, value.areas)} value={value.covered + value.unverified} aria-label="Documented research areas" /><p>{value.covered} covered · {value.unverified} explicitly unverified · {value.pending} pending</p></section>;
    }
    protected renderTopics(current: RepositoryContext): React.ReactNode {
        const query = this.topicQuery.trim().toLowerCase();
        const topics = current.topics.filter(topic => !query || `${topic.id} ${topic.title} ${topic.summary} ${topic.whenToUse}`.toLowerCase().includes(query));
        const groups = new Map<string, ContextTopicLink[]>();
        for (const topic of topics) { const category = topic.id.split('/')[0]; const group = groups.get(category) || []; group.push(topic); groups.set(category, group); }
        const labels: Record<string, string> = { architecture: 'Architecture', services: 'Services', modules: 'Functional modules', capabilities: 'Capabilities', data: 'Data and storage', integration: 'Integrations', patterns: 'Architecture patterns', testing: 'Testing', operations: 'Operations' };
        return <><div className="context-topic-picker"><label>Find a topic<input className="theia-input" type="search" value={this.topicQuery} placeholder="Service, module or capability…" onChange={event => { this.topicQuery = event.currentTarget.value; this.update(); }} /></label>
            <label>Architecture topic<select className="theia-select" value={topics.some(topic => topic.id === this.topic) ? this.topic : ''} onChange={event => { if (event.currentTarget.value) void this.loadTopic(current.repository, event.currentTarget.value); }}><option value="" disabled>{topics.length ? 'Select a topic' : 'No matching topics'}</option>{[...groups].map(([category, entries]) => <optgroup key={category} label={labels[category] || category}>{entries.map(topic => <option key={topic.id} value={topic.id}>{topic.title}</option>)}</optgroup>)}</select></label></div>
            <p className="context-topic-count">{topics.length} of {current.topics.length} topics</p>
            {current.coverage && <details className="context-coverage"><summary>Coverage · {current.coverage.covered} covered · {current.coverage.unverified} unverified{current.coverage.pending ? ` · ${current.coverage.pending} pending` : ''}</summary><ul>{current.coverage.areas.map(area => <li key={area.id}><strong>{area.title}</strong><span>{area.kind} · {area.status}</span>{area.topics.map(id => <button className="context-source" key={id} onClick={() => void this.loadTopic(current.repository, id)}>{current.topics.find(topic => topic.id === id)?.title || id}</button>)}</li>)}</ul></details>}
        </>;
    }
    protected renderEmpty(current?: ProjectContextIndex['repositories'][number]): React.ReactNode {
        const working = !!current && (this.starting === current.id || current.job?.state === 'running');
        const review = !!current?.job?.review;
        const stopped = !!current?.job && ['failed', 'cancelled', 'interrupted'].includes(current.job.state);
        const title = working ? `Analyzing ${current!.id}` : review ? 'Tool policy requires approval' : stopped ? 'Analysis has stopped' : current ? `Context for ${current.id}` : 'Connect a repository';
        const description = working ? 'The repository is being studied for architecture, patterns and source examples. Saved topics will appear here automatically.'
            : review ? 'The Context publish policy is set to Ask. Resolve it in the repository panel, or choose Allow in Tools for automatic saves.'
                : stopped ? 'Use the repository panel to review the reason and retry analysis. Saved topics will appear here when analysis completes.'
                    : current ? 'Start analysis from the repository panel. It creates a compact map of architecture, patterns and source examples.'
                        : 'Add a repository to build project context and explore its architecture.';
        return <><h2 className="context-column-heading">Repository context</h2>
            <section className="context-empty" aria-label="Repository context status" aria-busy={working}>
                <div className="context-empty-heading"><span className={`codicon ${working ? 'codicon-loading codicon-modifier-spin' : 'codicon-book'}`} aria-hidden="true" /><h3>{title}</h3></div>
                <p>{description}</p>
                {working && <small className="context-empty-note">You can keep working while analysis runs.</small>}
                {!current && <button className="context-primary" onClick={() => void this.commands.executeCommand('governed-ide:open-repositories')}>Connect repository</button>}
            </section></>;
    }
    protected render(): React.ReactNode {
        const current = this.index?.repositories.find(repo => repo.id === this.repository); const selected = this.selection?.topics[0];
        return <div className="project-context-root"><div className="project-page project-context-page">
            <BackLink destination="Workbench" onClick={() => void this.commands.executeCommand('governed-ide:open-chat')} />
            <header className="context-page-header"><div><h1>Project context</h1><p>Generated from repository research. The short index is included automatically; topics are loaded when needed.</p></div></header>
            {this.error && <div className="context-alert" role="alert">{this.error}</div>}{this.feedback && <div className="context-feedback" role="status">{this.feedback}</div>}
            <div className="context-layout"><aside className="context-repositories"><h2>Repositories</h2>{!this.index && <p>Loading project context…</p>}{this.index?.repositories.length === 0 && <p>No repositories connected.</p>}{this.index?.repositories.map(repo => {
                const working = repo.job && ['running', 'awaiting_approval'].includes(repo.job.state); const status = repo.job?.review ? 'Review required' : working ? 'Researching…' : repo.context ? repo.context.freshness === 'current' ? 'Saved context' : repo.context.freshness === 'changed' ? 'Code changed' : 'Needs verification' : 'Not analyzed';
                return <section className={`context-repository${repo.id === this.repository ? ' selected' : ''}`} key={repo.id}><button className="context-repository-select" onClick={() => this.chooseRepository(repo.id)}><strong>{repo.id}</strong><small>{status}</small></button><p>{repo.context?.summary || 'Research the architecture, existing patterns and useful implementation examples.'}</p><div className="context-repository-actions"><button className="context-secondary" disabled={!!working || this.starting === repo.id} onClick={() => void this.analyze(repo.id)}>{working || this.starting === repo.id ? 'Researching…' : repo.context ? 'Refresh analysis' : 'Analyze repository'}</button>{working && <button className="context-text-button" onClick={() => void this.tasks.cancel(repo.job!.taskId).then(() => this.refresh()).catch(error => { this.error = String(error.message || error); this.update(); })}>Stop</button>}</div>{repo.job && ['failed', 'cancelled', 'interrupted'].includes(repo.job.state) && <p className="context-job-error">{repo.job.error || `Research ${repo.job.state}. Run the analysis again to retry.`}</p>}{repo.job?.review && <section className="context-policy-approval"><strong>Tool policy approval</strong><p>The Context publish policy is set to Ask. Set it to Allow in Tools for automatic analysis updates.</p><div className="context-repository-actions"><button className="context-primary" onClick={() => void this.tasks.respondInteraction(repo.job!.review!.interactionId, { approved: true }).then(() => this.refresh()).catch(error => { this.error = String(error.message || error); this.update(); })}>Allow saving</button><button className="context-secondary" onClick={() => void this.tasks.respondInteraction(repo.job!.review!.interactionId, { approved: false }).then(() => this.refresh()).catch(error => { this.error = String(error.message || error); this.update(); })}>Deny</button></div></section>}{repo.context && <small className="context-revision">Updated {new Date(repo.context.updatedAt).toLocaleString()} · {repo.context.revision === 'uncommitted' ? 'Uncommitted snapshot' : repo.context.revision.slice(0, 8)}{repo.context.dirty ? ' · Working-tree changes' : ''}</small>}</section>;
            })}</aside><main className="context-topics">{current?.job?.progress && ['running', 'awaiting_approval'].includes(current.job.state) && this.renderProgress(current.job.progress)}{current?.context ? <><div className="context-section-heading"><div><h2>Architecture topics</h2><p>Load one topic at a time. Source files stay in the repository.</p></div></div>{current.context.freshness !== 'current' && <div className="context-stale">{current.context.note}</div>}{this.renderTopics(current.context)}{this.loadingTopic ? <p>Loading selected topic…</p> : selected && <article className="context-topic"><h3>{selected.title}</h3><p className="context-topic-summary">{selected.summary}</p><div className="context-when"><strong>Use for</strong> {selected.whenToUse}</div>{selected.facts.length > 0 && <><h4>Observed patterns</h4><ul>{selected.facts.map((fact, index) => <li key={index}><p>{fact.text}</p><div className="context-evidence">{fact.evidence.map(path => this.source(path))}</div></li>)}</ul></>}{selected.examples.length > 0 && <><h4>Existing examples</h4>{selected.examples.map((example, index) => <div className="context-example" key={index}><p>{example.purpose}</p>{this.source(example.path)}{example.symbol && <code>{example.symbol}</code>}</div>)}</>}{selected.unknowns.length > 0 && <><h4>Not yet verified</h4><ul className="context-unknowns">{selected.unknowns.map((unknown, index) => <li key={index}>{unknown}</li>)}</ul></>}<footer>Generated observations from selected source files. They do not replace team rules or a check of the current code.</footer></article>}</> : this.renderEmpty(current)}</main></div>
        </div></div>;
    }
}

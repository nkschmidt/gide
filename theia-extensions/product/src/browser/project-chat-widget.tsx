import { ConversationWorkPanel } from './conversation-work';
import { conversationTranscriptEntries } from '../common/conversation-delivery';
import { ChatHistoryCache } from '../common/chat-history-cache';
import { TaskListItem } from './task-list-item';
import { ConversationService,ConversationOperation,ConversationEntry } from '../common/conversation-service';
import { presentConversation, conversationPending, conversationStateLabel } from '../common/conversation-document';
import { ConversationCard } from './conversation-entry';
import { ChatMessageInput } from './chat-message-input';
import { ScheduleService, TaskSchedule } from '../common/schedule-service';
import { ProjectButton } from './project-button';
import { TaskTimings } from './task-timings';
import { SpeechSetup } from './speech/speech-setup';
import { DictationSession } from './speech/dictation-session';
import { BrowserAudioCapture } from './speech/browser-audio';
import { NativeSpeechRecognizer } from './speech/recognizer';
import { ProjectService } from '../common/project-service';
import { ChatPanel } from './chat-tool-card';
import { ModelConnectionService, modelProblem } from '../common/model-connection';
import { ModelConnectionRecovery } from './model-connection-recovery';
import { TaskContinuationOption } from '../common/task-continuation';
import { WindowService } from '@theia/core/lib/browser/window/window-service';
import { ProjectContextIndex } from '../common/project-context';
import { isTaskClosed, toolOperation, acceptanceUnresolved } from '../common/task-service';
import * as React from '@theia/core/shared/react';
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import { ReactWidget } from '@theia/core/lib/browser/widgets/react-widget';
import { Message } from '@theia/core/lib/browser/widgets/widget';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { CommandService } from '@theia/core/lib/common/command';
import { Action, Task, TaskService, TaskSnapshot, TaskExecutionSummary } from '../common/task-service';
import { OpenerService, open } from '@theia/core/lib/browser';
import { ProjectToolService, ImplementationChoice } from '../common/project-tool-service';
import { ToolEditor } from './tool-editor';
import { chatLink } from '../common/chat-markdown';
import URI from '@theia/core/lib/common/uri';

const stateLabel = (state: string) => ({paused:'Paused',passed:'Completed',timed_out:'Timed out'}[state] || conversationStateLabel(state));


function publicationResult(action: Action): { status: 'published' | 'created' | 'existing'; url: string; linkKind?: string } | undefined {
    if (!['git_pull_request', 'github_pull_request'].includes(toolOperation(action)) || action.state !== 'succeeded') return undefined;
    try {
        const result = JSON.parse(action.result || '');
        const url = new URL(result.url);
        if (url.protocol === 'https:' && !url.username && !url.password && ['published', 'created', 'existing'].includes(result.status)) return result;
    } catch { /* Failed or skipped publication has no usable link. */ }
    return undefined;
}

function Icon({ name }: { name: 'plus' | 'send' | 'stop' | 'history' | 'chat' | 'search' | 'microphone' | 'clock' }): React.ReactElement {
    const paths = { clock:'M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18M12 7v5l3 2', microphone: 'M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0V5zM5 10v2a7 7 0 0 0 14 0v-2M12 19v3m-4 0h8', plus: 'M12 5v14M5 12h14', send: 'M12 19V5m-6 6 6-6 6 6', stop: 'M7 7h10v10H7z', history: 'M4 5h16v14H4zM9 5v14', chat: 'M20 11a8 8 0 0 1-8 8H5l-3 3V11a9 9 0 0 1 18 0Z', search: 'm20 20-5-5m2-5a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z' };
    return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} fill={name === 'stop' ? 'currentColor' : 'none'} /></svg>;
}

@injectable()
export class ProjectChatWidget extends ReactWidget {
    static readonly ID = 'governed-ide:project-chat';
    @inject(SpeechSetup) protected readonly speechSetup: SpeechSetup;
    private dictationTask?: string;
    private readonly dictation = new DictationSession(new BrowserAudioCapture(), new NativeSpeechRecognizer(() => this.speechSetup.service), text => {
        const task = this.activeChat();
        if (task && task.id === this.dictationTask && !isTaskClosed(task)) this.setDraft(text);
    }, () => this.update());
    @inject(WorkspaceService) protected readonly workspace: WorkspaceService;
    @inject(TaskService) protected readonly tasks: TaskService;
    @inject(ConversationService) protected readonly chat:ConversationService;
    @inject(ModelConnectionService) protected readonly modelConnections: ModelConnectionService;
    @inject(CommandService) protected readonly commands: CommandService;
    @inject(ProjectToolService) protected readonly projectTools: ProjectToolService;
    protected implementationChoices: ImplementationChoice[] = [];
    private proposalCatalogId?: string;
    @inject(WindowService) protected readonly windows: WindowService;
    private readonly pendingPublicationLinks = new Set<string>();
    @inject(ProjectService) protected readonly projects: ProjectService;
    @inject(OpenerService) protected readonly opener: OpenerService;
    @inject(ScheduleService) protected readonly scheduleService:ScheduleService;
    private scheduled:TaskSchedule[]=[];
    private selectedExecutionId?:string;
    private olderExecutions:TaskExecutionSummary[]=[];
    private executionCursor?:number;
    private executionHistoryLoaded=false;
    private backgroundAttention:{projectPath:string;title:string;scheduleId:string;state:string}[]=[];
    protected conversations: Task[] = [];
    protected snapshot?: TaskSnapshot;
    protected activeId?: string;
    private followUpOptions: TaskContinuationOption[] = [];
    private followUpError = '';
    private followUpRequest?: { sourceId: string; workflowId: string; requestId: string };
    protected query = '';
    protected historyVisible = true;
    protected historyWidth = 230;
    protected resizingHistory = false;
    protected storageKey = '';
    protected projectPath = '';
    protected projectName = '';
    protected storageWarning = '';
    private readonly historyCache=new ChatHistoryCache();
    private olderRequest?:object;
    private historyErrorCursor?:string;
    private get loadingOlder():boolean{return !!this.olderRequest;}
    private scrollAnchor?:{height:number;top:number};
    protected scrollToLatest = true;
    protected loading = true;
    protected contextIndex?: ProjectContextIndex;
    protected contextError = '';
    protected modelConfigured = false;
    protected checkingContext = false;
    protected startingAnalysis = false;
    protected analysisError = '';
    private initializedTasks = false;
    protected busy = false;
    protected refreshing = false;
    protected readonly drafts = new Map<string, string>();
    protected draftTimer?: ReturnType<typeof setTimeout>;
    protected draftQueue = Promise.resolve();
    protected pendingSend?: { taskId: string; text: string; id: string };

    constructor() {
        super(); this.id = ProjectChatWidget.ID; this.title.label = 'Workbench';
        this.title.caption = 'Project workbench — pinned'; this.title.closable = false;
        this.title.iconClass = 'codicon codicon-comment-discussion';
        this.addClass('project-chat-widget'); this.update();
    }
    @postConstruct() protected initializeChat(): void {
        const resource = this.workspace.workspace?.resource;
        this.projectName = resource?.path.base === 'project.theia-workspace' ? resource.parent.path.base : resource?.path.base || 'Project';
        this.projectPath = resource?.parent.path.toString() || '';
        this.storageKey = `governed-ide:chat:v1:${resource?.toString() || 'project'}`;
        try {
            const width = Number(localStorage.getItem('governed-ide:tasks-width'));
            if (Number.isFinite(width) && width >= 190) this.historyWidth = Math.min(520, width);
        } catch { /* Use the default width when browser storage is unavailable. */ }
        this.toDispose.push(this.speechSetup.onDidChange(() => this.update()));
        this.toDispose.push({ dispose: () => this.dictation.dispose() });
        void this.refreshContext();
        const contextInterval = setInterval(() => { if (this.isVisible) void this.refreshContext(); }, 5000);
        this.toDispose.push({ dispose: () => clearInterval(contextInterval) });
        const interval = setInterval(() => { if (!this.loading && !this.busy) void this.refresh().catch(() => { this.storageWarning = 'Connection lost. Your tasks remain saved locally. Reconnecting…'; this.update(); }); }, 1200);
        this.toDispose.push({ dispose: () => { clearInterval(interval); if (this.draftTimer) clearTimeout(this.draftTimer); void this.flushDrafts(); } });
    }
    protected override onActivateRequest(message: Message): void {
        super.onActivateRequest(message);
        if (this.projectPath) void this.refreshContext();
    }

    protected get contextReady(): boolean {
        const repositories = this.contextIndex?.repositories;
        return this.modelConfigured && !this.contextError && !!repositories?.length && repositories.every(repository => !!repository.context);
    }

    protected async refreshContext(): Promise<void> {
        if (this.checkingContext || this.isDisposed) return;
        this.checkingContext = true;
        try {
            const [index, model] = await Promise.all([this.tasks.projectContext(this.projectPath), this.projects.modelSettings(this.projectPath)]);
            this.contextIndex = index; this.modelConfigured = !!model;
            this.contextError = '';
            if (this.contextReady && !this.initializedTasks) {
                this.initializedTasks = true;
                await this.initializeTasks();
            }
        } catch (error) {
            this.contextError = error instanceof Error ? error.message : 'Could not check project context.';
        } finally {
            this.checkingContext = false;
            this.update();
        }
    }

    protected async analyzeProject(): Promise<void> {
        if (this.startingAnalysis) return;
        this.startingAnalysis = true;
        this.analysisError = '';
        this.update();
        try {
            await this.tasks.analyzeProject(this.projectPath);
            await this.refreshContext();
        } catch (error) {
            this.analysisError = error instanceof Error ? error.message : 'Could not start project analysis.';
        } finally {
            this.startingAnalysis = false;
            this.update();
        }
    }

    protected renderSetup(): React.ReactNode {
        const repositories = this.contextIndex?.repositories;
        const pending = repositories?.filter(repository => !repository.context) || [];
        const working = pending.some(repository => ['running', 'awaiting_approval'].includes(repository.job?.state || ''));
        const needsReview = pending.some(repository => repository.job?.review);
        const failure = pending.find(repository => ['failed', 'cancelled', 'interrupted'].includes(repository.job?.state || ''));
        return <div className="chat-transcript"><section className="chat-welcome" aria-label="Project setup">
            <div className="chat-welcome-icon"><span className="codicon codicon-repo" aria-hidden="true" /></div>
            {this.contextError ? <>
                <h1>Could not check project readiness</h1>
                <p role="alert">{this.contextError}</p>
                <button className="context-primary" onClick={() => void this.refreshContext()}>Retry</button>
            </> : !repositories ? <h1>Checking project readiness…</h1> : repositories.length === 0 ? <>
                <h1>Connect your first repository</h1>
                <p>Add an existing Git folder or clone a repository to start working on this project.</p>
                <button className="context-primary" onClick={() => void this.commands.executeCommand('governed-ide:open-repositories')}>Connect repository</button>
            </> : !this.modelConfigured ? <>
                <h1>Choose a model connection</h1>
                <p>Select and save a connection in Settings before starting project analysis.</p>
                <button className="context-primary" onClick={() => void this.commands.executeCommand('governed-ide:open-settings')}>Choose model</button>
            </> : <>
                <h1>{needsReview ? 'Review project analysis' : working || this.startingAnalysis ? 'Analyzing project…' : 'Analyze your project'}</h1>
                <p>Workbench opens when the connected repositories have saved project context.</p>
                <ul className="workbench-repository-status">{repositories.map(repository => <li key={repository.id}>
                    <strong>{repository.id}</strong>
                    <span>{repository.context ? 'Ready' : repository.job?.review ? 'Review required' : repository.job?.state === 'running' ? 'Analyzing…' : repository.job?.state === 'completed' ? 'No context saved' : repository.job?.state || 'Analysis required'}</span>
                </li>)}</ul>
                {this.analysisError && <p className="chat-runtime-error" role="alert">{this.analysisError}</p>}
                {failure && <p className="chat-runtime-error" role="alert">{failure.job?.error || 'Analysis ended before context was saved.'}</p>}
                <div className="context-repository-actions">
                    {!working && <button className="context-primary" disabled={this.startingAnalysis} onClick={() => void this.analyzeProject()}>{failure?.job?.state === 'interrupted' ? 'Continue analysis' : failure ? 'Retry analysis' : 'Analyze project'}</button>}
                    {(working || failure) && <button className="context-secondary" onClick={() => void this.commands.executeCommand('governed-ide:open-context')}>Open project context</button>}
                </div>
            </>}
        </section></div>;
    }

    // Close All/Close Others skip non-closable titles; also ignore direct close requests.
    protected onCloseRequest(_message: Message): void { /* Chat remains attached for the project lifetime. */ }
    protected activeChat(): Task | undefined { return this.conversations.find(chat => chat.id === this.activeId); }
    protected async initializeTasks(): Promise<void> {
        try {
            this.conversations = await this.chat.list(this.projectPath);
            this.scheduled=await this.scheduleService.list(this.projectPath);
            this.backgroundAttention=(await this.scheduleService.attention()).filter(item=>item.projectPath!==this.projectPath);
            try { this.activeId = localStorage.getItem(`${this.storageKey}:selected`) || undefined; } catch { /* Selection is optional. */ }
            if (!this.conversations.some(task => task.id === this.activeId)) {
                this.activeId = this.conversations.find(task=>!task.scheduleId)?.id || this.conversations[0]?.id;
            }
            if (!this.conversations.length) this.activeId = (await this.chat.create(this.projectPath)).id;
            await this.refresh();
        } catch (error) { this.storageWarning = this.errorText(error); }
        finally { this.loading = false; this.update(); }
    }
    protected async refresh(): Promise<void> {
        if (this.refreshing || this.isDisposed) return;
        this.refreshing = true;
        try {
            this.conversations = await this.chat.list(this.projectPath);
            this.scheduled=await this.scheduleService.list(this.projectPath);
            this.backgroundAttention=(await this.scheduleService.attention()).filter(item=>item.projectPath!==this.projectPath);
            for (const task of this.conversations) if (isTaskClosed(task)) this.drafts.delete(task.id);
            const id = this.activeId;
            if (id) {
                const selectedExecution=this.selectedExecutionId;
                const snapshot = await this.chat.snapshot(id,selectedExecution,{limit:20});
                if (id === this.activeId&&selectedExecution===this.selectedExecutionId) {
                    this.conversations = this.conversations.map(task => task.id === id ? snapshot.task : task);
                    for (const action of snapshot.actions) {
                        if (!this.pendingPublicationLinks.has(action.id) || ['requested', 'preparing', 'awaiting_approval', 'running'].includes(action.state)) continue;
                        this.pendingPublicationLinks.delete(action.id);
                        const result = publicationResult(action);
                        if (result?.status === 'published' && result.linkKind === 'form') {
                            try { this.windows.openNewWindow(result.url, { external: true }); } catch { /* The result card still links to the form. */ }
                        }
                    }
                    if (isTaskClosed(snapshot.task)) { this.drafts.delete(id); if (this.dictation.active) this.dictation.cancel(); }
                    if(!this.snapshot)this.scrollToLatest=true;
                    const transcript = this.node.querySelector('.chat-transcript');
                    const following = !transcript || transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight < 80;
                    if(following&&!this.loadingOlder&&(this.snapshot?.messages.slice(-1)[0]?.id!==snapshot.messages.slice(-1)[0]?.id||this.snapshot?.actions.slice(-1)[0]?.id!==snapshot.actions.slice(-1)[0]?.id||this.snapshot?.response?.text!==snapshot.response?.text||this.snapshot?.actions.slice(-1)[0]?.updatedAt!==snapshot.actions.slice(-1)[0]?.updatedAt))this.scrollToLatest=true;
                    if(this.snapshot?.task.executionId && this.snapshot.task.executionId!==snapshot.task.executionId){this.drafts.delete(id);this.dictation.cancel();}
                    this.snapshot = this.historyCache.update(snapshot);
                    if (!isTaskClosed(snapshot.task) && snapshot.task.workflow?.phase === 'completed') {
                        try {
                            const options = await this.chat.followUps(id);
                            if (id === this.activeId) { this.followUpOptions = options; this.followUpError = ''; }
                        } catch (error) {
                            if (id === this.activeId) { this.followUpOptions = []; this.followUpError = this.errorText(error); }
                        }
                    } else { this.followUpOptions = []; this.followUpError = ''; }
                }
            }
            const proposal = this.snapshot?.interactions.find(request => request.kind === 'tool_proposal' && conversationPending(this.snapshot!,request));
            if (proposal && proposal.id !== this.proposalCatalogId) { this.implementationChoices = (await this.projectTools.list(this.projectPath)).implementations; this.proposalCatalogId = proposal.id; }
            this.update();
        } finally { this.refreshing = false; }
    }
    protected override onAfterHide(message: Message): void { super.onAfterHide(message); if (this.dictation.active) this.dictation.cancel(); }
    private toggleDictation(): void {
        if (this.dictation.active) { void this.dictation.stop().catch(() => this.dictation.cancel()); return; }
        const task = this.activeChat(); const status = this.speechSetup.status;
        if (!task || isTaskClosed(task) || !status || status.state !== 'ready') return;
        this.dictationTask = task.id;
        void this.dictation.start(status, this.drafts.get(task.id) ?? task.draft);
    }
    protected errorText(error: unknown): string { return error instanceof Error ? error.message : 'The operation failed. Please try again.'; }
    protected async perform(operation: () => Promise<void>): Promise<void> {
        if (this.busy) return; this.busy = true; this.storageWarning = ''; this.update();
        try { await operation(); await this.refresh(); }
        catch (error) { this.storageWarning = this.errorText(error); }
        finally { this.busy = false; this.update(); }
    }
    protected resizeHistory(width: number): void {
        const available = this.node.querySelector('.project-chat')?.clientWidth || 1000;
        this.historyWidth = Math.round(Math.max(190, Math.min(520, available / 2, width)));
        this.update();
    }
    protected saveHistoryWidth(): void {
        this.resizingHistory = false;
        try { localStorage.setItem('governed-ide:tasks-width', String(this.historyWidth)); } catch { /* Resizing still works for this session. */ }
        this.update();
    }
    protected selectTask(id: string): void {
        if (id !== this.activeId) this.dictation.cancel();
        this.selectedExecutionId=undefined;this.olderExecutions=[];this.executionCursor=undefined;this.executionHistoryLoaded=false;
        this.historyCache.reset();this.olderRequest=undefined;this.historyErrorCursor=undefined;this.scrollAnchor=undefined;
        this.activeId = id; this.followUpOptions = []; this.followUpError = ''; this.snapshot = undefined; this.scrollToLatest = true;
        this.rememberActiveTask();
        void this.refresh().catch(error => { this.storageWarning = this.errorText(error); this.update(); }); this.update();
    }
    private rememberActiveTask(): void {
        try {
            const key = `${this.storageKey}:selected`;
            if (this.activeId) localStorage.setItem(key, this.activeId);
            else localStorage.removeItem(key);
        } catch { /* Selection is optional. */ }
    }
    revealTask(id: string): void { if (this.conversations.some(task => task.id === id)) this.selectTask(id); }
    protected newChat(): void { if (!this.contextReady) return; void this.perform(async () => { await this.flushDrafts(); const task = await this.chat.create(this.projectPath); this.conversations.unshift(task); this.selectTask(task.id); }); }
    protected setDraft(text: string): void {
        const task = this.activeChat();
        if (!task || isTaskClosed(task) || this.busy && !this.dictation.active) return; this.drafts.set(task.id, text);
        if (this.draftTimer) clearTimeout(this.draftTimer);
        this.draftTimer = setTimeout(() => { void this.flushDrafts().catch(error => { this.storageWarning = this.errorText(error); this.update(); }); }, 250);
        this.update();
    }
    protected async flushDrafts(): Promise<void> {
        if (this.draftTimer) clearTimeout(this.draftTimer);
        const pending = [...this.drafts];
        this.draftQueue = this.draftQueue.catch(() => undefined).then(async () => { for (const [id, text] of pending) { if (this.drafts.get(id) === text) await this.tasks.saveDraft(id, text); } });
        await this.draftQueue;
    }
    protected send(): void {
        if (this.dictation.active) return;
        if (!this.contextReady) return;
        const task = this.activeChat(); const text = task && (this.drafts.get(task.id) ?? task.draft).trim();
        if (!task || isTaskClosed(task) || !text || ['running', 'awaiting_approval'].includes(task.state)) return;
        if (this.pendingSend?.taskId !== task.id || this.pendingSend.text !== text) this.pendingSend = { taskId: task.id, text, id: crypto.randomUUID() };
        const request = this.pendingSend;
        void this.perform(async () => { await this.flushDrafts(); await this.dispatchConversation({kind:'message',text,requestId:request.id},task); this.drafts.set(task.id, ''); this.pendingSend = undefined; this.scrollToLatest = true; });
    }
    private startFollowUp(workflowId: string): void {
        const source = this.activeChat();
        if (!source || isTaskClosed(source) || source.workflow?.phase !== 'completed') return;
        if (this.followUpRequest?.sourceId !== source.id || this.followUpRequest.workflowId !== workflowId) {
            this.followUpRequest = { sourceId: source.id, workflowId, requestId: crypto.randomUUID() };
        }
        const request = this.followUpRequest;
        void this.perform(async () => {
            await this.dispatchConversation({kind:'followup',id:request.workflowId,requestId:request.requestId},source);
            const task = (await this.chat.snapshot(request.sourceId)).task;
            this.conversations = [task, ...this.conversations.filter(item => item.id !== task.id)];
            this.followUpRequest = undefined;
            this.selectTask(task.id);
        });
    }
    private renderScheduledControls(task:Task,snapshot?:TaskSnapshot):React.ReactNode {
        const schedule=this.scheduled.find(item=>item.taskId===task.id);
        if(!schedule)return null;
        const next=schedule.enabled&&schedule.nextAt?`Next run · ${new Date(schedule.nextAt).toLocaleString('en',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false,timeZoneName:'short'})}`:schedule.enabled?'Waiting for completion':'Schedule paused';
        const executions=[...this.olderExecutions,...snapshot?.executions||[]].filter((entry,index,all)=>all.findIndex(item=>item.id===entry.id)===index).sort((a,b)=>b.number-a.number);
        return <section className="scheduled-controls" aria-label="Scheduled task controls">
            <div className="scheduled-controls-heading">
                <div className="scheduled-controls-summary"><strong>{schedule.title}</strong><small>{next}</small></div>
                <div className="scheduled-controls-actions" role="toolbar" aria-label="Schedule actions">
                    <ProjectButton variant="secondary" disabled={this.busy} onClick={()=>this.newScheduledChat(schedule.id)}><span className="codicon codicon-edit" aria-hidden="true"/>Edit</ProjectButton>
                    <ProjectButton variant="secondary" disabled={this.busy} onClick={()=>void this.perform(async()=>{await this.scheduleService.pause(this.projectPath,schedule.id,schedule.revision,schedule.enabled);})}><span className={`codicon codicon-${schedule.enabled?'debug-pause':'play'}`} aria-hidden="true"/>{schedule.enabled?'Pause':'Resume'}</ProjectButton>
                    <ProjectButton variant="primary" disabled={this.busy||!!schedule.activeExecutionId} onClick={()=>void this.perform(()=>this.scheduleService.runNow(this.projectPath,schedule.id))}><span className="codicon codicon-play" aria-hidden="true"/>Run now</ProjectButton>
                    <ProjectButton variant="danger" className="scheduled-remove" aria-label="Remove scheduled task" title="Remove scheduled task" disabled={this.busy||!!schedule.activeExecutionId} onClick={()=>void this.perform(async()=>{await this.scheduleService.remove(this.projectPath,schedule.id,schedule.revision);this.activeId=undefined;this.snapshot=undefined;})}><span className="codicon codicon-trash" aria-hidden="true"/></ProjectButton>
                </div>
            </div>
            <div className="scheduled-execution-row"><label className="scheduled-execution-picker"><span>Execution</span><select className="project-select" value={this.selectedExecutionId||''} onChange={event=>{this.selectedExecutionId=event.target.value||undefined;this.snapshot=undefined;this.historyCache.reset();this.olderRequest=undefined;this.historyErrorCursor=undefined;this.scrollAnchor=undefined;this.scrollToLatest=true;void this.refresh();}}><option value="">Current execution</option>{executions.map(execution=><option value={execution.id} key={execution.id}>#{execution.number} · {new Date(execution.createdAt).toLocaleString('en',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false})} · {stateLabel(execution.state)}</option>)}</select></label>
                {(this.executionCursor||!this.executionHistoryLoaded&&snapshot?.executions?.length===50&&snapshot.executions[0].number>1)&&<ProjectButton variant="secondary" disabled={this.busy} onClick={()=>void this.perform(async()=>{const page=await this.tasks.executionHistory(task.id,this.executionCursor||snapshot?.executions?.[0].number);this.olderExecutions.push(...page.items);this.executionCursor=page.nextBefore;this.executionHistoryLoaded=true;})}>Load older executions</ProjectButton>}
            </div>
            {!this.selectedExecutionId && task.intent?.id==='schedule-planning' && task.intent.data?.scheduleId===schedule.id && !isTaskClosed(task) && <div className="scheduled-editing-status"><small>Editing schedule. Scheduled runs wait until editing is finished.</small><ProjectButton variant="secondary" disabled={this.busy || !['idle','completed'].includes(task.state)} onClick={()=>void this.perform(()=>this.dispatchConversation({kind:'complete'},task))}>Finish editing</ProjectButton></div>}
            {schedule.error&&<p role="alert" className="chat-runtime-error">{schedule.error}</p>}
        </section>;
    }
    private newScheduledChat(scheduleId?:string):void{
        if(!this.contextReady)return;
        void this.perform(async()=>{await this.flushDrafts();if(scheduleId){const snapshot=await this.scheduleService.edit(this.projectPath,scheduleId,`edit:${Date.now()}:${Math.random().toString(36).slice(2)}`);this.selectedExecutionId=undefined;this.selectTask(snapshot.task.id);}else{const task=await this.tasks.create(this.projectPath,{id:'schedule-planning',data:{}});this.conversations.unshift(task);this.selectTask(task.id);}});
    }
    protected renderHistory(): React.ReactNode {
        const matches=(title:string)=>title.toLowerCase().includes(this.query.toLowerCase());
        const drafts=this.conversations.filter(task=>!task.scheduleId&&task.intent?.id==='schedule-planning'&&!isTaskClosed(task)&&matches(task.title));
        const conversations=this.conversations.filter(task=>!task.scheduleId&&!drafts.some(draft=>draft.id===task.id)&&matches(task.title));
        const scheduled=this.scheduled.filter(item=>matches(item.title));
        const today=new Date().toDateString();
        const card=(task:Task,title=task.title,detail?:string)=><TaskListItem key={task.id} task={task} title={title} detail={detail} active={this.activeId===task.id} onSelect={()=>this.selectTask(task.id)}/>;
        return <aside className="chat-history" aria-label="Project tasks" style={{width:this.historyWidth}}>
            <div className="chat-history-heading"><strong>Tasks</strong><button className="chat-icon-button" title="New task" aria-label="New task" disabled={this.busy||this.loading} onClick={()=>this.newChat()}><Icon name="plus"/></button></div>
            <div className="chat-search"><Icon name="search"/><input aria-label="Search tasks" placeholder="Search tasks" value={this.query} onChange={event=>{this.query=event.currentTarget.value;this.update();}}/></div>
            <div className="chat-history-list">
                <section><div className="chat-history-section-heading"><h3>Scheduled</h3><button className="chat-icon-button" title="New scheduled task" aria-label="New scheduled task" disabled={this.busy||!this.contextReady} onClick={()=>this.newScheduledChat()}><Icon name="plus"/></button></div>
                    {drafts.map(task=>card(task,task.title,'Planning'))}
                    {scheduled.map(schedule=>{const task=this.conversations.find(item=>item.id===schedule.taskId);if(!task)return null;const next=schedule.enabled?(schedule.nextAt?`Next: ${new Date(schedule.nextAt).toLocaleString('en',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'})}`:'Waiting for completion'):'Paused';return card(task,schedule.title,`${schedule.activeExecutionId?'Execution open · ':''}${next}`);})}
                </section>
                {['Today','Earlier'].map(group=>{const entries=conversations.filter(chat=>(new Date(chat.updatedAt).toDateString()===today?'Today':'Earlier')===group);return entries.length>0&&<section key={group}><h3>{group}</h3>{entries.map(chat=>card(chat))}</section>;})}
                {!conversations.length&&!drafts.length&&!scheduled.length&&<div className="chat-history-empty"><Icon name="chat"/><strong>{this.query?'No matches':'No tasks yet'}</strong><p>{this.query?'Try another search.':'Create a task or plan a scheduled task.'}</p></div>}
            </div>
            <footer className="chat-history-footer">Saved on this computer · this project only</footer>
        </aside>;
    }
    protected render(): React.ReactNode {
        const active = this.activeChat(); const snapshot = this.snapshot?.task.id === this.activeId ? this.snapshot : undefined;
        const messages = snapshot?.messages || [];
        const document=snapshot?presentConversation(snapshot,this.followUpOptions):undefined;
        const running = !!active && ['running', 'awaiting_approval'].includes(active.state);
        const readOnly = !!active && (isTaskClosed(active)||!!this.selectedExecutionId);
        const showChat = this.contextReady || running || readOnly;
        const pausedWorkflow = active?.state === 'idle' && active.workflow?.phase === 'active';
        const draft = active ? this.drafts.get(active.id) ?? active.draft : '';
        const latestRun = snapshot?.runs[snapshot.runs.length - 1];
        const workflowSelection = snapshot?.interactions.find(request => request.kind === 'workflow_selection' && conversationPending(snapshot!,request));
        const toolAccess = snapshot?.interactions.find(request => request.kind === 'workflow_tools' && conversationPending(snapshot!,request));
        const question = snapshot?.interactions.find(request => request.kind === 'question' && conversationPending(snapshot!,request));
        return <div className={`project-chat${this.historyVisible ? '' : ' history-hidden'}${this.resizingHistory ? ' resizing-history' : ''}`}>
            <main className="chat-main">
                <header className="chat-main-header"><div className="chat-header-left"><div><strong>{(showChat && active?.title) || 'Project workbench'}</strong><span>{this.projectName} · {snapshot?.providerName || 'Model'}</span></div></div><div className="chat-header-actions">{snapshot?.timings?.length ? <TaskTimings timings={snapshot.timings} usage={snapshot.modelUsage} localUsage={snapshot.localInference} contextUsage={snapshot.contextUsage} /> : null}<button className="chat-context-button" onClick={() => void this.commands.executeCommand('governed-ide:open-settings')}>Settings</button><button className="chat-context-button" onClick={() => void this.commands.executeCommand('governed-ide:open-repositories')}>Repositories</button><button className="chat-context-button" onClick={() => void this.commands.executeCommand('governed-ide:open-context')}>Project context</button><button className="chat-context-button" onClick={() => void this.commands.executeCommand('governed-ide:open-workflow')}>Workflow</button>{showChat && <button className="chat-icon-button" aria-label={this.historyVisible ? 'Hide tasks' : 'Show tasks'} title="Toggle tasks" onClick={() => { this.historyVisible = !this.historyVisible; this.update(); }}><Icon name="history" /></button>}</div></header>
                {showChat ? <>
                {this.backgroundAttention.length>0&&<div className="scheduled-background-notice" role="status">Scheduled tasks need attention in other projects: {this.backgroundAttention.map(item=><button key={item.scheduleId} className="project-back-link" onClick={()=>void this.workspace.openWorkspace(new URI(`${item.projectPath}/project.theia-workspace`).withScheme('file'),{preserveWindow:true})}>{item.title} · {item.state}</button>)}</div>}
                {active?.scheduleId&&this.renderScheduledControls(active,snapshot)}
                <div className="chat-transcript" onScroll={event=>{this.historyErrorCursor=undefined;this.prefetchHistory(event.currentTarget);}} ref={element => { if(element&&this.scrollAnchor){element.scrollTop=this.scrollAnchor.top+element.scrollHeight-this.scrollAnchor.height;this.scrollAnchor=undefined;}else if (element && this.scrollToLatest) { element.scrollTop = element.scrollHeight; this.scrollToLatest = false; } if(element)requestAnimationFrame(()=>{if(!this.isDisposed&&this.node.contains(element))this.prefetchHistory(element);}); }}>
                    {this.loadingOlder&&<div className="chat-history-loading" role="status"><span>Loading earlier messages…</span></div>}
                    {active?.intent?.id==='schedule-planning'&&!messages.length&&<div className="chat-message-column"><div className="chat-planning-intro"><strong>{active.intent.data?.scheduleId?'Update the schedule':'Plan a scheduled task'}</strong><p>{active.intent.data?.scheduleId?'Describe the changes. The assistant will read the current schedule and clarify anything missing.':'Describe what should run and when. The assistant will clarify the schedule, workflow, delivery and permissions before saving.'}</p></div></div>}
                    {snapshot&&<div className="chat-message-column">{conversationTranscriptEntries(document!).filter(entry=>!['workflow','error'].includes(entry.kind)).map(entry=>this.renderConversationEntry(this.selectedExecutionId?{...entry,actions:[]}:entry))}</div>}

                </div>
                {readOnly && !active?.scheduleId && <div className="chat-composer-area">
                    {this.renderWorkflow(active!)}
                    {!!active?.acceptance?.criteria.some(acceptanceUnresolved) && <details className="chat-acceptance"><summary>Completed with remaining items</summary><ul>{active.acceptance.criteria.filter(acceptanceUnresolved).map(item => <li key={item.id}>{item.text}: {item.evidence?.freshness === 'stale' && 'Evidence needs revalidation. '}{item.explanation || item.status.replace('_', ' ')}</li>)}</ul></details>}
                    {this.followUpError && <div className="chat-runtime-error" role="alert">{this.followUpError}</div>}
                </div>}
                {active && !readOnly && <div className="chat-composer-area">
                    {!!active.acceptance?.criteria.some(acceptanceUnresolved) && active.workflow?.phase === 'completed' && <details className="chat-acceptance"><summary>Remaining acceptance items ({active.acceptance.criteria.filter(acceptanceUnresolved).length})</summary><ul>{active.acceptance.criteria.filter(acceptanceUnresolved).map(item => <li key={item.id}>{item.text} · {item.status.replace('_', ' ')}{item.evidence?.freshness === 'stale' ? ' · Evidence needs revalidation' : ''}{item.explanation ? `: ${item.explanation}` : ''}</li>)}</ul><small>Completing the task acknowledges these remaining items; it does not mark them as verified.</small></details>}
                    {active.workflow?.phase === 'completed' && !running && <div className="chat-completed-actions">
                        {document?.actions.filter(action=>action.operation.kind==='followup'||action.operation.kind==='complete').map(action=><ProjectButton key={action.id} variant="secondary" disabled={this.busy||!this.contextReady||!!question||!!workflowSelection||!!toolAccess} onClick={()=>{if(action.operation.kind==='followup')this.startFollowUp(action.operation.id);else void this.perform(()=>this.dispatchConversation(action.operation,active));}}>{action.label}</ProjectButton>)}
                    </div>}
                    {this.followUpError && <div className="chat-runtime-error" role="alert">{this.followUpError}</div>}
                    {latestRun?.error && (latestRun.providerProblem || latestRun.kind === 'model' && latestRun.state === 'failed' && !latestRun.providerId ? <ModelConnectionRecovery key={latestRun.id} problem={latestRun.providerProblem || modelProblem(snapshot?.providerId || '', 'unknown')} service={this.modelConnections} openExternal={url => this.windows.openNewWindow(url, { external: true })} /> : <div className="chat-runtime-error" role="alert">{latestRun.error}</div>)}
                    {active && (pausedWorkflow || ['failed', 'cancelled', 'interrupted'].includes(active.state)) && <div className="chat-run-controls"><span>{pausedWorkflow ? 'Workflow paused before the step result.' : `${stateLabel(active.state)}. Nothing will restart automatically.`}</span>{snapshot?.messages.some(message => message.role === 'user') && <button disabled={this.busy} onClick={() => void this.perform(() => this.dispatchConversation({kind:'resume'},active))}>Continue</button>}</div>}
                    {document&&<ConversationWorkPanel work={document.work} renderEntry={entry=>this.renderConversationEntry(entry)}/>}
                    {this.renderWorkflow(active)}
                    <form className="chat-composer" onSubmit={event => { event.preventDefault(); this.send(); }}>{this.dictation.active ? <div className="chat-dictation-live" ref={node => { if (node) node.scrollTop = node.scrollHeight; }} role="textbox" aria-label="Message" aria-readonly="true"><span>{this.dictation.stableText}</span>{this.dictation.stableText && this.dictation.tentativeText && !/\s$/.test(this.dictation.stableText) ? ' ' : ''}<span className="chat-dictation-tentative">{this.dictation.tentativeText}</span>{!this.dictation.stableText && !this.dictation.tentativeText && <span className="chat-dictation-tentative">Listening…</span>}</div> : <ChatMessageInput key={`${active?.id}:${active?.executionId}`} readOnly={this.dictation.active} aria-label="Message" placeholder={toolAccess ? 'Review the requested step tools above…' : workflowSelection ? 'Choose how to proceed above…' : question ? (question.question?.options.length ? 'Choose an option above, or type your answer…' : 'Type your answer…') : active?.workflow?.phase === 'review' ? 'Ask about the result or describe changes…' : active?.intent?.id==='schedule-planning'?'Describe what to schedule or change…':'Describe a task or answer the current questions…'} rows={3} maxLength={32000} disabled={this.loading || !active || !!workflowSelection || !!toolAccess} value={draft} onValueChange={text => this.setDraft(text)} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); this.send(); } }} />}<div className="chat-composer-toolbar"><span className={`chat-dictation-hint${this.dictation.state === 'recording' ? ' is-listening' : ''}`} role="status">{this.dictation.state === 'preparing' ? 'Preparing microphone and Parakeet…' : this.dictation.state === 'recording' ? 'Listening · stop to edit or send' : this.dictation.state === 'finishing' ? 'Finishing dictation…' : this.dictation.hint}</span><button type="button" className="dictation-button" aria-label={this.dictation.active ? 'Stop dictation' : 'Start dictation'} title={this.dictation.active ? 'Stop dictation' : this.speechSetup.status?.state === 'ready' ? 'Dictate with local Parakeet' : 'Parakeet setup is not ready. Open Settings → Voice.'} aria-pressed={this.dictation.active} disabled={this.dictation.state === 'finishing' || !this.dictation.active && (this.busy || this.loading || !!workflowSelection || !!toolAccess || this.speechSetup.status?.state !== 'ready')} onClick={() => this.toggleDictation()}><Icon name={this.dictation.active ? 'stop' : 'microphone'} /></button><button type={running ? 'button' : 'submit'} aria-label={running ? 'Stop' : 'Send message'} title={running ? 'Stop' : 'Send message'} disabled={this.busy || this.loading || !active || (!running && (this.dictation.active || !!workflowSelection || !!toolAccess || !draft.trim()))} onClick={running ? () => void this.perform(() => this.dispatchConversation({kind:'cancel'},active)) : undefined}><Icon name={running ? 'stop' : 'send'} /></button></div></form>{this.dictation.error && <div className="chat-dictation-error" role="alert">{this.dictation.error}<button type="button" onClick={() => void this.speechSetup.openSettings()}>Voice settings</button></div>}<div className={`chat-composer-hint${this.storageWarning ? ' chat-runtime-error' : ''}`} role={this.storageWarning ? 'alert' : undefined}>{this.storageWarning || (toolAccess ? 'Review the requested step tools above to continue.' : workflowSelection ? 'Select a workflow above to continue.' : 'Enter to send · Shift + Enter for a new line')}</div></div>}
                </> : this.renderSetup()}
            </main>
            {showChat && this.historyVisible && <><div className="chat-history-resizer" role="separator" aria-label="Resize tasks panel" aria-orientation="vertical" aria-valuemin={190} aria-valuemax={520} aria-valuenow={this.historyWidth} tabIndex={0}
                onPointerDown={event => { if (event.button !== 0) return; event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); this.resizingHistory = true; this.update(); }}
                onPointerMove={event => { if (this.resizingHistory) this.resizeHistory(event.currentTarget.parentElement!.getBoundingClientRect().right - event.clientX); }}
                onPointerUp={event => { if (this.resizingHistory) { event.currentTarget.releasePointerCapture(event.pointerId); this.saveHistoryWidth(); } }}
                onLostPointerCapture={() => { if (this.resizingHistory) this.saveHistoryWidth(); }}
                onDoubleClick={() => { this.resizeHistory(230); this.saveHistoryWidth(); }}
                onKeyDown={event => { if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); this.resizeHistory(this.historyWidth + (event.key === 'ArrowLeft' ? 20 : -20)); this.saveHistoryWidth(); } }}
            />{this.renderHistory()}</>}
        </div>;
    }
    private prefetchHistory(element:HTMLElement):void{
        if(element.clientHeight>0&&element.scrollTop<=320&&this.historyCache.cursor!==this.historyErrorCursor)void this.loadOlderMessages();
    }
    private async loadOlderMessages():Promise<void>{
        const cursor=this.historyCache.cursor,id=this.activeId,execution=this.selectedExecutionId;
        if(!cursor||!id||!this.snapshot||this.loadingOlder)return;
        const request={};this.olderRequest=request;this.historyCache.beginBrowsing();this.update();
        try{
            const page=await this.chat.snapshot(id,execution,{limit:20,before:cursor});
            if(this.olderRequest!==request||id!==this.activeId||execution!==this.selectedExecutionId||page.task.executionId!==this.snapshot?.task.executionId)return;
            const element=this.node.querySelector('.chat-transcript');
            if(element)this.scrollAnchor={height:element.scrollHeight,top:element.scrollTop};
            this.snapshot=this.historyCache.prepend(page);this.scrollToLatest=false;
        }catch(error){if(this.olderRequest===request){this.historyErrorCursor=cursor;this.storageWarning=this.errorText(error);}}
        finally{if(this.olderRequest===request){this.olderRequest=undefined;this.update();}}
    }
    protected async openChatLink(href: string): Promise<void> {
        const target = chatLink(href); if (!target) return;
        try {
            if (target.kind === 'external') await open(this.opener, new URI(target.href));
            else {
                const repository = /^repositories\/([^/]+)\/(.+)$/.exec(target.path);
                const task = this.activeChat();
                if (repository && task) await open(this.opener, new URI(await this.tasks.repositoryFile(task.id, repository[1], repository[2])));
                else { const root = this.workspace.workspace?.resource.parent; if (root) await open(this.opener, root.resolve(target.path)); }
            }
        } catch (error) { this.storageWarning = this.errorText(error); this.update(); }
    }
    protected renderWorkflow(task:Task):React.ReactNode{
        if(!this.snapshot||this.snapshot.task.id!==task.id||(!this.snapshot.history?.hasMore&&!this.snapshot.messages.some(message=>message.role==='user')))return null;
        const entry=presentConversation(this.snapshot).entries.find(item=>item.kind==='workflow');if(!entry)return null;
        return <div className="chat-workflow-state" aria-label="Workflow progress"><div className="chat-workflow-title"><strong title={entry.title}>{entry.title}</strong><small className="chat-workflow-status">{entry.status}</small></div></div>;
    }
    private async dispatchConversation(operation:ConversationOperation,task:Task|undefined=this.activeChat()):Promise<void>{
        if(operation.kind==='open-task'){const target=await this.chat.open(this.projectPath,operation.taskId);this.conversations=await this.chat.list(this.projectPath);this.selectTask(target.id);return;}
        if(!task?.executionId)throw new Error('Select a conversation first.');
        await this.chat.dispatch(this.projectPath,{taskId:task.id,executionId:task.executionId,operation});
    }
    private renderConversationEntry(entry:ConversationEntry):React.ReactNode{
        const request=entry.kind==='interaction'?this.snapshot?.interactions.find(item=>'interaction:'+item.id===entry.id):undefined;
        if(request?.kind==='tool_proposal'&&request.state==='pending'&&entry.actions.some(action=>action.id==='save')){
            const control=entry.actions.find(action=>action.id==='save');
            return <ChatPanel key={entry.id} className="chat-question"><h3>Proposed tool · {request.tool?.name}</h3><ToolEditor tool={request.tool!} implementations={this.implementationChoices.length?this.implementationChoices:undefined} builtin={request.tool?.id.startsWith('builtin.')} editing busy={this.busy} saveLabel="Approve tool definition" cancelLabel="Reject proposal" onSave={tool=>{if(control?.operation.kind==='interaction')void this.perform(()=>this.dispatchConversation({...control.operation,response:{save:true,tool}} as ConversationOperation));}} onCancel={()=>{const reject=entry.actions.find(action=>action.id==='reject');if(reject)void this.perform(()=>this.dispatchConversation(reject.operation));}}/></ChatPanel>;
        }
        return <ConversationCard key={entry.id} entry={entry} busy={this.busy} onLink={href=>void this.openChatLink(href)} onAction={operation=>void this.perform(async()=>{
            if(operation.kind==='interaction'&&'approved' in operation.response&&operation.response.approved){const item=this.snapshot?.interactions.find(value=>value.id===operation.id),action=this.snapshot?.actions.find(value=>value.id===item?.actionId);if(action&&['git_pull_request','github_pull_request'].includes(toolOperation(action)))this.pendingPublicationLinks.add(action.id);}
            await this.dispatchConversation(operation);
        })}/>;
    }
}

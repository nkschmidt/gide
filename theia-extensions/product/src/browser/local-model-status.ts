import { FrontendApplicationContribution } from '@theia/core/lib/browser';
import { AbstractDialog } from '@theia/core/lib/browser/dialogs';
import { StatusBar, StatusBarAlignment } from '@theia/core/lib/browser/status-bar/status-bar';
import { CommandContribution, CommandRegistry } from '@theia/core/lib/common/command';
import { inject, injectable } from '@theia/core/shared/inversify';
import { LOCAL_MODEL_REQUIREMENTS, LocalModelStatus, ProjectService } from '../common/project-service';

const entryId = 'governed-ide:local-model';
const statusCommand = { id: 'governed-ide:local-model-status', label: 'Local model status' };
const retryCommand = { id: 'governed-ide:retry-local-model', label: 'Retry local model setup' };
interface SetupView { state: 'running' | 'ready' | 'error'; phase: string; error?: string; percentage?: number; downloaded?: string; }

function setupView(status?: LocalModelStatus, error?: string): SetupView {
    if (!status) return { state: 'error', phase: 'Cannot check local model status', error: error || 'The IDE connection is unavailable. Retry to reconnect.' };
    const job = status.job;
    if (job?.state === 'error') return { state: 'error', phase: job.phase, error: job.error };
    if (job?.state === 'running') {
        const percentage = job.total > 0 ? Math.min(100, Math.max(0, Math.floor(job.completed / job.total * 100))) : undefined;
        const bytes = (value: number): string => value >= 1024 ** 3 ? `${(value / 1024 ** 3).toFixed(2)} GB` : `${(value / 1024 ** 2).toFixed(1)} MB`;
        return { state: 'running', phase: job.phase, percentage, downloaded: job.total > 1 ? `${bytes(job.completed)} / ${bytes(job.total)}` : undefined };
    }
    if (job?.state === 'done' && status.running && LOCAL_MODEL_REQUIREMENTS.every(requirement=>status.models.includes(requirement.model))) return { state: 'ready', phase: 'Ready for local script review' };
    if (job?.state === 'done') return { state: 'error', phase: 'Local model is unavailable', error: 'The local runtime stopped or the model is missing. Retry setup to restore it.' };
    return { state: 'running', phase: 'Checking local model setup' };
}

class LocalModelDialog extends AbstractDialog<void> {
    private readonly phase = document.createElement('p');
    private readonly progress = document.createElement('progress');
    private readonly amount = document.createElement('p');
    private readonly detail = document.createElement('p');
    private readonly retryButton: HTMLButtonElement;
    constructor(retry: () => Promise<void>) {
        super({ title: 'Local model', maxWidth: 520, wordWrap: 'break-word' });
        this.contentNode.classList.add('local-model-setup');
        const model = document.createElement('strong'); model.textContent = LOCAL_MODEL_REQUIREMENTS.map(requirement=>`${requirement.label}: ${requirement.model}`).join(' · ');
        this.phase.setAttribute('role', 'status');
        this.progress.max = 100; this.progress.setAttribute('aria-label', 'Local model setup progress');
        this.amount.className = 'local-model-amount';
        this.detail.className = 'local-model-detail'; this.detail.setAttribute('role', 'alert');
        const hint = document.createElement('p'); hint.className = 'local-model-hint';
        hint.textContent = 'Setup runs in the background. You can close this window; its status remains in the bottom bar.';
        this.contentNode.append(model, this.phase, this.progress, this.amount, this.detail, hint);
        this.retryButton = this.appendButton('Retry setup', true);
        this.addAction(this.retryButton, () => { void retry(); });
        this.appendCloseButton('Close');
    }
    get value(): void { return; }
    showStatus(view: SetupView, retrying: boolean): void {
        this.phase.textContent = view.state === 'ready' ? `Ready · ${view.phase}` : view.phase;
        this.progress.hidden = view.state !== 'running';
        if (view.percentage === undefined) this.progress.removeAttribute('value'); else this.progress.value = view.percentage;
        this.amount.textContent = view.percentage === undefined ? '' : `${view.percentage}%${view.downloaded ? ` · ${view.downloaded}` : ''}`;
        this.amount.hidden = view.state !== 'running' || view.percentage === undefined;
        this.detail.textContent = view.error || '';
        this.detail.hidden = !view.error;
        this.retryButton.hidden = view.state !== 'error';
        this.retryButton.disabled = retrying;
    }
}

@injectable()
export class LocalModelStatusContribution implements FrontendApplicationContribution, CommandContribution {
    @inject(ProjectService) protected readonly projects: ProjectService;
    @inject(StatusBar) protected readonly statusBar: StatusBar;
    protected timer?: ReturnType<typeof setTimeout>;
    protected stopped = false;
    private sequence = 0;
    private retrying = false;
    private view: SetupView = { state: 'running', phase: 'Checking local model setup' };
    private dialog?: LocalModelDialog;

    registerCommands(commands: CommandRegistry): void {
        commands.registerCommand(statusCommand, { execute: () => this.openStatus() });
        commands.registerCommand(retryCommand, { execute: () => this.retry() });
    }
    private async openStatus(): Promise<void> {
        if (this.dialog) { this.dialog.activate(); return; }
        const dialog = this.dialog = new LocalModelDialog(() => this.retry());
        dialog.showStatus(this.view, this.retrying);
        void this.refresh();
        try { await dialog.open(); } finally { this.dialog = undefined; }
    }
    private async retry(): Promise<void> {
        if (this.retrying) return;
        this.retrying = true;
        this.dialog?.showStatus(this.view, true);
        clearTimeout(this.timer);
        ++this.sequence;
        try { await this.projects.installLocalModel(); await this.refresh(); }
        catch (error) {
            this.view = setupView(undefined, error instanceof Error ? error.message : 'Local model setup could not start. Retry.');
            await this.display();
            this.schedule();
        } finally { this.retrying = false; this.dialog?.showStatus(this.view, false); }
    }
    onStart(): void { void this.refresh(); }
    onStop(): void { this.stopped = true; ++this.sequence; clearTimeout(this.timer); this.dialog?.close(); }
    private schedule(): void {
        clearTimeout(this.timer);
        if (!this.stopped) this.timer = setTimeout(() => void this.refresh(), this.view.state === 'running' ? 1500 : 10000);
    }
    protected async refresh(): Promise<void> {
        clearTimeout(this.timer);
        const sequence = ++this.sequence;
        let status: LocalModelStatus | undefined;
        let error: string | undefined;
        try { status = await this.projects.modelStatus(); }
        catch (cause) { error = cause instanceof Error ? cause.message : undefined; }
        if (this.stopped || sequence !== this.sequence) return;
        this.view = setupView(status, error);
        await this.display();
        this.schedule();
    }
    private async display(): Promise<void> {
        const view = this.view;
        const text = view.state === 'ready' ? '$(check) Local model: Ready'
            : view.state === 'error' ? '$(warning) Local model: Setup failed — Retry'
            : `$(sync~spin) Local model: ${view.phase}${view.percentage === undefined ? '' : ` ${view.percentage}%`}`;
        await this.statusBar.setElement(entryId, {
            text, alignment: StatusBarAlignment.LEFT, priority: 10,
            tooltip: `${LOCAL_MODEL_REQUIREMENTS.map(requirement=>requirement.model).join(' · ')}\n${view.phase}${view.downloaded ? `\n${view.downloaded}` : ''}${view.error ? `\n${view.error}` : ''}\nClick for setup details${view.state === 'error' ? ' and retry' : ''}.`,
            command: statusCommand.id
        });
        this.dialog?.showStatus(view, this.retrying);
    }
}

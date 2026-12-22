import { injectable, inject } from '@theia/core/shared/inversify';
import { Emitter } from '@theia/core/lib/common/event';
import { FrontendApplicationContribution } from '@theia/core/lib/browser';
import { StatusBar, StatusBarAlignment } from '@theia/core/lib/browser/status-bar/status-bar';
import { CommandService } from '@theia/core/lib/common/command';
import { SpeechService, SpeechStatus, SpeechPreferences } from '../../common/speech-service';
@injectable()
export class SpeechSetup implements FrontendApplicationContribution {
    @inject(SpeechService) readonly service: SpeechService;
    @inject(StatusBar) private readonly statusBar: StatusBar;
    @inject(CommandService) private readonly commands: CommandService;
    status?: SpeechStatus; error = ''; busy = false;
    private preparedModel = '';
    private timer?: ReturnType<typeof setTimeout>; private stopped = false; private connectionError = false;
    private readonly changed = new Emitter<void>(); readonly onDidChange = this.changed.event;
    onStart(): void { void this.refresh(); }
    onStop(): void { this.stopped = true; clearTimeout(this.timer); this.changed.dispose(); }
    async refresh(): Promise<void> {
        clearTimeout(this.timer);
        try { this.status = await this.service.status(); if (this.connectionError) this.error = ''; this.connectionError = false;
            if (this.status.state === 'ready' && this.preparedModel !== this.status.revision) { this.preparedModel = this.status.revision; void this.service.prepareRecognition().catch(error => { this.error = error instanceof Error ? error.message : 'Parakeet could not initialize.'; this.changed.fire(); }); } }
        catch { this.connectionError = true; this.error = 'Cannot check Parakeet setup. Reconnect to the IDE and retry.'; }
        if (this.stopped) return;
        this.changed.fire(); const state = this.status?.state;
        const percentage = this.status?.total ? Math.floor(this.status.completed / this.status.total * 100) : undefined;
        await this.statusBar.setElement('governed-ide:speech', { alignment: StatusBarAlignment.LEFT, priority: 9,
            text: this.error || state === 'error' ? '$(warning) Parakeet: Setup failed' : state === 'ready' ? '$(mic) Parakeet: Ready' : `$(sync~spin) Parakeet: ${percentage ?? 0}%`,
            tooltip: `${this.status?.phase || this.error}${this.status?.error ? `\n${this.status.error}` : ''}\nClick to open Settings → Voice.`,
            command: 'governed-ide:speech-settings' });
        this.timer = setTimeout(() => void this.refresh(), state === 'downloading' || state === 'checking' ? 1500 : 10000);
    }
    async openSettings(): Promise<void> { await this.commands.executeCommand('governed-ide:open-settings', 'voice'); }
    async save(value: SpeechPreferences): Promise<boolean> { return this.perform(() => this.service.save(value)); }
    async retry(): Promise<void> { this.preparedModel = '';  await this.perform(() => this.service.retry()); }
    private async perform(operation: () => Promise<SpeechStatus>): Promise<boolean> {
        if (this.busy) return false; this.busy = true; this.error = ''; this.connectionError = false; this.changed.fire();
        try { this.status = await operation(); return true; } catch (error) { this.error = error instanceof Error ? error.message : 'Parakeet setup failed.'; return false; }
        finally { this.busy = false; this.changed.fire(); void this.refresh(); }
    }
}

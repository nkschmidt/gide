import * as React from '@theia/core/shared/react';
import { injectable, inject, postConstruct } from '@theia/core/shared/inversify';
import { SettingsSectionController } from '../settings-section';
import { ProjectButton } from '../project-button';
import { SpeechModelId, SpeechLanguage } from '../../common/speech-service';
import { SpeechSetup } from './speech-setup';

@injectable()
export class VoiceSettings extends SettingsSectionController {
    readonly id = 'voice' as const; readonly label = 'Voice';
    @inject(SpeechSetup) protected readonly setup: SpeechSetup;
    private model?: SpeechModelId; private language?: SpeechLanguage;
    override get isBusy(): boolean { return this.setup.busy; }
    @postConstruct() protected init(): void { this.toDispose.push(this.setup.onDidChange(() => this.update())); }
    override activate(): void { void this.setup.refresh(); }
    render(): React.ReactNode {
        const status = this.setup.status; const model = this.model || status?.model || 'parakeet-v3-q8'; const language = this.language || status?.language || 'auto';
        const percent = status?.total ? Math.min(100, Math.floor(status.completed / status.total * 100)) : 0;
        return <section className="settings-section voice-settings"><header><h2>Voice dictation</h2><p>Local Parakeet recognition for the chat composer. Settings apply to every project in this IDE.</p></header>
            <div className="voice-setup-status" role="status"><strong>{status?.state === 'ready' ? 'Parakeet is ready' : status?.phase || 'Checking Parakeet setup…'}</strong>
                {status?.state === 'downloading' && <><progress max={100} value={percent} aria-label="Parakeet download progress"/><span>{percent}% · {(status.completed / 1024 ** 2).toFixed(1)} / {(status.total / 1024 ** 2).toFixed(1)} MB</span></>}
                {(this.setup.error || status?.error) && <p className="context-error" role="alert">{this.setup.error || status?.error}</p>}
                {(this.setup.error || status?.state === 'error') && <ProjectButton disabled={this.setup.busy} onClick={() => void this.setup.retry()}>Retry Parakeet setup</ProjectButton>}
            </div>
            <form className="project-form project-form-stack" onSubmit={event => { event.preventDefault(); void this.setup.save({ model, language }).then(saved => { if (saved) { this.model = undefined; this.language = undefined; } this.update(); }); }}>
                <label>Parakeet model<select aria-label="Parakeet model" value={model} disabled={this.setup.busy} onChange={event => { this.model = event.currentTarget.value as SpeechModelId; this.update(); }}>
                    {(status?.models || [{ id: 'parakeet-v3-q8', name: 'Parakeet TDT 0.6B v3', bytes: 0 }]).map(item => <option key={item.id} value={item.id}>{item.name}{item.bytes ? ` · ${Math.round(item.bytes / 1024 ** 2)} MB` : ''}</option>)}
                </select></label>
                <p className="form-hint">Parakeet TDT 0.6B v3 detects the spoken language automatically. Q8 uses the same model and native engine as MeetScribe. Confirmed words stay stable while the tentative tail is refined.</p>
                <ProjectButton type="submit" variant="primary" disabled={this.setup.busy}>Save voice settings</ProjectButton>
            </form>
            <p className="form-hint">The speech runtime is included with the IDE. The selected model downloads automatically when the IDE starts. Recognition runs in the IDE's native local process; microphone audio is not sent to a model provider or saved as a recording. In web/headless mode, audio travels to the IDE server you connected to. Microphone access requires localhost or HTTPS.</p>
        </section>;
    }
}

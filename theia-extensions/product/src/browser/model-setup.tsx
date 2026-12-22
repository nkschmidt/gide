import { ProjectButton } from './project-button';
import * as React from '@theia/core/shared/react';
import { ModelConnectionService, ModelConnectionStatus } from '../common/model-connection';
import { ProjectService } from '../common/project-service';

/** Provider-agnostic setup shared by project creation and project settings. */
export function ModelSetup({ projectPath, projects, connections, openExternal, onSaved, actionLabel = 'Save connection' }: {
    projectPath: string; projects: ProjectService; connections: ModelConnectionService;
    openExternal(url: string): Promise<unknown> | void; onSaved(): void; actionLabel?: string;
}): React.ReactElement {
    const [providers, setProviders] = React.useState<{ id: string; name: string }[]>([]);
    const [selected, setSelected] = React.useState(''); const [status, setStatus] = React.useState<ModelConnectionStatus>();
    const [busy, setBusy] = React.useState(false); const [error, setError] = React.useState('');
    const [instructions, setInstructions] = React.useState<string[]>(); const [loginUrl, setLoginUrl] = React.useState('');
    const [saved, setSaved] = React.useState(false);
    React.useEffect(() => { let alive = true;
        void Promise.all([connections.list(), projects.modelSettings(projectPath).catch(() => undefined)]).then(([catalog, current]) => {
            if (alive) { setProviders(catalog); setSelected(current?.providerId || catalog[0]?.id || ''); }
        }).catch(() => { if (alive) setError('Could not load model connections. Reopen this page to retry.'); });
        return () => { alive = false; };
    }, [connections, projects, projectPath]);
    React.useEffect(() => { if (!selected) return; let alive = true;
        setStatus(undefined); setInstructions(undefined); setLoginUrl(''); setSaved(false); setError('');
        const check = async () => {
            try { const next = await connections.status(selected); if (!alive) return; setStatus(next); }
            catch { if (alive) setError('Could not check the model connection.'); }
        }; void check(); return () => { alive = false; };
    }, [selected, connections]);
    const check = async () => { setBusy(true); setError(''); try { setStatus(await connections.status(selected)); } catch { setError('Could not check the model connection.'); } finally { setBusy(false); } };
    const recover = async (action: string) => { setBusy(true); setError(''); try {
        const recovery = await connections.recover(selected, action);
        if (recovery.kind === 'browser') { const url = new URL(recovery.url); if (!['https:', 'http:'].includes(url.protocol)) throw new Error(); setLoginUrl(recovery.url); await openExternal(recovery.url); }
        else setInstructions(recovery.instructions);
        setStatus(await connections.status(selected));
    } catch { setError('Could not start connection setup.'); } finally { setBusy(false); } };
    const save = async () => { setBusy(true); setError(''); try { await projects.saveModels(projectPath, selected); setSaved(true); onSaved(); }
        catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not save model connection.'); } finally { setBusy(false); } };
    // Poll pending browser sign-in without tying the component to an OAuth implementation.
    React.useEffect(() => { if (status?.state !== 'pending') return; let alive = true; const timer = setInterval(() => { void connections.status(selected).then(next => { if (alive) setStatus(next); }).catch(() => { if (alive) setError('Could not check sign-in.'); }); }, 2000); return () => { alive = false; clearInterval(timer); }; }, [status?.state, selected, connections]);
    return <section className="model-section">
        <label>Model connection<select value={selected} disabled={busy} onChange={event => setSelected(event.currentTarget.value)}>
            {providers.map(provider => <option key={provider.id} value={provider.id}>{provider.name}</option>)}
        </select></label>
        <p role="status">{status ? status.state === 'connected' ? `Connected${status.account ? ` as ${status.account}` : ''}.` : status.state === 'pending' ? 'Waiting for sign-in…' : 'Connection needs attention.' : 'Checking connection…'}</p>
        {status?.problem && <p>{status.problem.message}</p>}
        {(instructions || status?.instructions)?.map((line, index) => <p className="form-hint" key={index}>{line}</p>)}
        <div className="tool-buttons">{status?.actions.map(action => <ProjectButton key={action.id} variant="secondary" disabled={busy} onClick={() => void recover(action.id)}>{action.label}</ProjectButton>)}
            {loginUrl && <ProjectButton variant="secondary" onClick={() => void openExternal(loginUrl)}>Open sign-in page</ProjectButton>}
            <ProjectButton variant="secondary" disabled={busy || !selected} onClick={() => void check()}>Check connection</ProjectButton>
            {status?.state === 'pending' && <ProjectButton variant="secondary" disabled={busy} onClick={() => { void connections.cancel(selected).then(check).catch(() => setError('Could not cancel sign-in.')); }}>Cancel sign-in</ProjectButton>}
        </div>
        <p className="form-hint">Applies to new tasks. Existing tasks keep their model connection. Workflow, memory and tool permissions remain managed by the IDE.</p>
        {error && <p className="form-error" role="alert">{error}</p>}
        {saved && <p role="status">Connection saved.</p>}
        <ProjectButton variant="primary" disabled={busy || status?.state !== 'connected'} onClick={() => void save()}>{busy ? 'Please wait…' : actionLabel}</ProjectButton>
    </section>;
}

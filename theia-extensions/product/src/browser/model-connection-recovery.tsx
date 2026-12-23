import { ProjectButton } from './project-button';
import * as React from '@theia/core/shared/react';
import { ModelConnectionService, ModelConnectionStatus, ModelProblem } from '../common/model-connection';
export function ModelConnectionRecovery({ problem, service, openExternal }: { problem: ModelProblem; service: ModelConnectionService; openExternal(url: string): Promise<unknown> | void }): React.ReactElement {
    const toolSchemaFailure=problem.kind==='request'&&(!!problem.tool||problem.code==='invalid_function_parameters');
    const [status, setStatus] = React.useState<ModelConnectionStatus>();
    const [busy, setBusy] = React.useState(false); const [error, setError] = React.useState('');
    const [instructions, setInstructions] = React.useState<string[]>(); const [loginUrl, setLoginUrl] = React.useState('');
    const [recovering, setRecovering] = React.useState(false); const [reconnected, setReconnected] = React.useState(false);
    React.useEffect(() => {
        if(toolSchemaFailure)return;
        let alive = true; let timer: ReturnType<typeof setTimeout>;
        const refresh = async () => {
            try {
                const next = await service.status(problem.providerId, problem.kind); if (!alive) return; setStatus(next);
                if (recovering && next.state !== 'pending') {
                    setRecovering(false); setLoginUrl('');
                    if (next.state === 'connected') setReconnected(true);
                    else setError(next.problem?.message || 'Sign-in did not complete. Please try again.');
                } else if (next.state === 'pending') timer = setTimeout(refresh, 2000);
            } catch { if (alive) { setRecovering(false); setError('Could not check the model connection. Check the application connection and try again.'); } }
        };
        void refresh(); return () => { alive = false; clearTimeout(timer); };
    }, [service, problem.providerId, problem.kind, recovering,toolSchemaFailure]);
    const recover = async (action: string) => {
        setBusy(true); setError(''); setInstructions(undefined); setReconnected(false);
        try {
            const result = await service.recover(problem.providerId, action);
            if (result.kind === 'browser') { const url = new URL(result.url); if (!['https:', 'http:'].includes(url.protocol)) throw new Error(); setLoginUrl(result.url); setRecovering(true); await openExternal(result.url); }
            else setInstructions(result.instructions);
        } catch { setError('Could not start recovery. Check connection status and try again.'); }
        finally { setBusy(false); }
    };
    if(toolSchemaFailure)return <section className="chat-connection-recovery" aria-label="Tool definition error"><strong>Tool definition needs attention{problem.tool?` · ${problem.tool}`:''}</strong><p role="alert">The IDE sent a tool definition that the model provider cannot accept. Reconnecting will not fix this.</p><p>Your task history is preserved. After updating the IDE, press Continue to retry.</p></section>;
    return <section className="chat-connection-recovery" aria-label="Model connection recovery">
        <strong>{status?.name || problem.providerId} · {reconnected ? 'Reconnected' : 'Connection needs attention'}</strong>
        <p role={reconnected ? 'status' : 'alert'}>{reconnected ? 'Connected. Press Continue when you are ready; the task has not restarted.' : problem.message}{!reconnected && problem.httpStatus ? ` (HTTP ${problem.httpStatus})` : ''}</p>
        {status?.account && <small>{status.account}</small>}
        {(instructions || (!reconnected ? status?.instructions : undefined))?.map((text, index) => <p key={index}>{text}</p>)}
        {!reconnected && status?.problem && status.problem.kind !== problem.kind && <p>{status.problem.message}</p>}
        <div className="tool-buttons">
            {!reconnected && status?.actions.map(action => <ProjectButton key={action.id} variant="secondary" disabled={busy || recovering} onClick={() => void recover(action.id)}>{action.label}</ProjectButton>)}
            {loginUrl && <ProjectButton variant="secondary" disabled={busy} onClick={() => void openExternal(loginUrl)}>Open sign-in page</ProjectButton>}
            {(recovering || status?.state === 'pending') && <ProjectButton variant="secondary" disabled={busy} onClick={() => { setBusy(true); void service.cancel(problem.providerId).then(() => { setRecovering(false); setLoginUrl(''); return service.status(problem.providerId, problem.kind); }).then(setStatus).catch(() => setError('Could not cancel sign-in.')).finally(() => setBusy(false)); }}>Cancel sign-in</ProjectButton>}
            {!recovering && <ProjectButton variant="secondary" disabled={busy} onClick={() => { setBusy(true); void service.status(problem.providerId, problem.kind).then(next => { setStatus(next); setReconnected(next.state === 'connected'); setError(''); }).catch(() => setError('Could not check the connection.')).finally(() => setBusy(false)); }}>Check connection</ProjectButton>}
        </div>
        {error && <p className="chat-runtime-error" role="alert">{error}</p>}
    </section>;
}

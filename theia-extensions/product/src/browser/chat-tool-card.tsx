import { ToolRiskResolution, ToolRiskAssessment } from '../common/tool-risk';
import * as React from '@theia/core/shared/react';

/** Shared visual primitives for chat tools and interactions. No execution/approval logic here. */
export function ChatPanel({ className = '', children, ...attributes }: React.HTMLAttributes<HTMLElement>): React.ReactElement {
    return <section {...attributes} className={`chat-panel ${className}`}>{children}</section>;
}
export function ChatToolCard({ title, target, status, expanded, actions, risk, assessment, environment, children }: {
    title: string; environment?: string; target?: string; status: string; expanded?: boolean; actions?: React.ReactNode; risk?: ToolRiskResolution; assessment?: ToolRiskAssessment; children: React.ReactNode;
}): React.ReactElement {
    return <ChatPanel className="chat-tool-card" aria-label={title}>
        <details open={expanded || undefined}>
            <summary><span className="chat-card-title">{title}</span>{target && <span className="chat-card-target" title={target}>{target}</span>}<small>{environment && <span className="chat-environment">{environment} · </span>}{status}</small></summary>
            <div className="chat-card-body">{(risk || assessment) && <div className="chat-local-assessment" data-risk={risk?.effective || assessment?.risk}><span>Risk · {risk?.effective || assessment?.risk}</span>{risk && <small className="chat-risk-source">Policy minimum: {risk.minimum} · Local model: {risk.assessed || 'not assessed'} · Final: {risk.effective}</small>}{assessment && <><p>{assessment.summary}</p><small>{assessment.model}</small></>}</div>}{children}</div>
        </details>
        {actions && <div className="chat-card-actions">{actions}</div>}
    </ChatPanel>;
}
export function ChatDisclosure({ title, children }: { title: string; children: React.ReactNode }): React.ReactElement {
    return <details className="chat-disclosure"><summary>{title}</summary><div>{children}</div></details>;
}
export function ChatCodeBlock({ text, language = 'text' }: { text: string; language?: string }): React.ReactElement {
    let content = text;
    if (language === 'json') { try { content = JSON.stringify(JSON.parse(text), undefined, 2); } catch { /* Plain output remains readable. */ } }
    return <div className="chat-code-block"><div className="chat-code-label">{language}</div><pre tabIndex={0} aria-label={`${language} content`}><code>{content}</code></pre></div>;
}

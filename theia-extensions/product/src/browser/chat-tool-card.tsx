import { MandatoryApprovalReason, ToolReviewAssessment } from '../common/tool-policy';
import * as React from '@theia/core/shared/react';

/** Shared visual primitives for chat tools and interactions. No execution/approval logic here. */
export function ChatPanel({ className = '', children, ...attributes }: React.HTMLAttributes<HTMLElement>): React.ReactElement {
    return <section {...attributes} className={`chat-panel ${className}`}>{children}</section>;
}
export function ChatToolCard({ title, target, status, activity, expanded, actions, approvalReasons, assessment, environment, children }: {
    title: string; activity?:string; environment?: string; target?: string; status: string; expanded?: boolean; actions?: React.ReactNode; approvalReasons?: MandatoryApprovalReason[]; assessment?: ToolReviewAssessment; children: React.ReactNode;
}): React.ReactElement {
    return <ChatPanel className="chat-tool-card" aria-label={title}>
        <details open={expanded || undefined}>
            <summary><span className="chat-card-title">{title}</span>{target && <span className="chat-card-target" title={target}>{target}</span>}<small>{activity&&<span className="chat-card-activity" role="status">{activity} · </span>}{environment && <span className="chat-environment">{environment} · </span>}{status}</small></summary>
            <div className="chat-card-body">{assessment && <div className="chat-local-assessment"><span>Local preflight review</span><p>{assessment.summary}</p><small>{assessment.model}</small></div>}{!!approvalReasons?.length && <div className="chat-approval-reasons"><strong>Approval reasons</strong><ul>{approvalReasons.map(reason => <li key={`${reason.source}:${reason.code}`}>{reason.message}</li>)}</ul></div>}{children}</div>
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

import * as React from '@theia/core/shared/react';
import { ChecklistItem, checklistStatusLabels } from '../common/checklist';

/** Read-only projection of saved model assessments; never derives or changes their status. */
export function ChecklistView({ items, stale }: { items: ChecklistItem[]; stale?: boolean }): React.ReactElement {
    return <div className="project-checklist">
        {stale && <p className="project-checklist-stale" role="status">Saved progress belongs to an earlier plan. Reassess it before treating it as current.</p>}
        <ul>{items.map(item => <li key={item.id} className={'project-checklist-item status-' + item.status}>
            <span className={'project-checklist-mark codicon codicon-' + (item.status === 'done' ? 'check' : item.status === 'blocked' ? 'error' : item.status === 'implemented' ? 'pass' : item.status === 'in_progress' ? 'loading' : item.status === 'deferred' ? 'clock' : 'circle-large-outline')} aria-label={checklistStatusLabels[item.status]} />
            <div className="project-checklist-content"><div className="project-checklist-heading"><span>{item.text}</span><span className="project-checklist-status">{checklistStatusLabels[item.status]}</span></div>
                {item.evidence && <details className="project-checklist-evidence"><summary>{item.status === 'blocked' ? 'Blocker' : 'Evidence'}</summary><p>{item.evidence}</p></details>}
            </div>
        </li>)}</ul>
    </div>;
}

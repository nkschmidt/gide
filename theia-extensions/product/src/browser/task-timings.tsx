import * as React from 'react';
import { TaskTimingSummary, TaskModelUsage } from '../common/task-service';
const labels: Record<string, string> = {
    'task.observe': 'Source observation', 'context.tools': 'Tool and environment schemas', 'tool.catalog': 'Tool catalog refresh', 'model.first_text': 'Time to first text', 'model.respond': 'Model response', 'context.instructions': 'Instructions', 'context.prepare': 'Context preparation',
    'context.summarize': 'History summarization', 'tool.prepare': 'Tool preparation', 'tool.prepare_handler': 'Handler preparation',
    'tool.policy': 'Policy checks', 'tool.execute': 'Tool execution', 'tool.after_action': 'After-action checks', 'approval.wait': 'Waiting for approval'
};
function duration(ms: number): string { return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`; }
export function TaskTimings({ timings, usage }: { timings: TaskTimingSummary[]; usage?: TaskModelUsage }): React.ReactElement {
    return <details className="chat-timings"><summary>Timing</summary><div className="chat-timings-content">
        <strong>Task timing</strong><p>Recorded work across this task. Nested stages overlap; parallel durations are not wall-clock totals.</p>
        {!!usage?.calls && <p>Provider usage ({usage.calls} reported responses): {usage.inputTokens.toLocaleString("en")} input tokens · {usage.cachedInputTokens.toLocaleString("en")} cached · {usage.outputTokens.toLocaleString("en")} output. Cached tokens are included in input; unreported usage is excluded.</p>}
        <table><thead><tr><th>Stage</th><th>Calls</th><th>Total</th><th>Longest</th></tr></thead><tbody>{timings.map(item => <tr key={item.stage}><td>{labels[item.stage] || item.stage}</td><td>{item.count}</td><td>{duration(item.totalMs)}</td><td>{duration(item.maxMs)}</td></tr>)}</tbody></table>
        <p>Context preparation includes summarization. Tool execution includes output review. Earlier work without timing records is excluded.</p>
    </div></details>;
}

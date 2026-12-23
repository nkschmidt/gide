import { TimeTrigger } from '../../../common/schedule-service';
export interface Clock {
    now(): number;
}
export class SystemClock implements Clock {
    now(): number { return Date.now(); }
}
export interface TriggerCalculator {
    validate(value: unknown): TimeTrigger;
    next(trigger: TimeTrigger, after: number, completedAt?: number): number | undefined;
}
/** Calendar rules use IANA time zones, skip nonexistent local times, and fire once on repeated times. */
export class CalendarTriggers implements TriggerCalculator {
    validate(value: unknown): TimeTrigger {
        if (!value || typeof value !== 'object' || Array.isArray(value))
            throw new Error('Choose a schedule trigger.');
        const t = value as TimeTrigger;
        const keys = Object.keys(t).sort().join(',');
        const positive = (n: number) => Number.isSafeInteger(n) && n >= 1000;
        if (t.kind === 'once' && keys === 'at,kind' && Number.isSafeInteger(t.at) && t.at > 0)
            return { ...t };
        if (t.kind === 'interval' && keys === 'anchor,everyMs,kind' && positive(t.everyMs) && Number.isSafeInteger(t.anchor) && t.anchor > 0)
            return { ...t };
        if (t.kind === 'after-completion' && keys === 'everyMs,kind' && positive(t.everyMs))
            return { ...t };
        if (t.kind === 'calendar' && keys === 'hour,kind,minute,timeZone,weekdays' && Number.isInteger(t.hour) && t.hour >= 0 && t.hour < 24 && Number.isInteger(t.minute) && t.minute >= 0 && t.minute < 60 && Array.isArray(t.weekdays) && t.weekdays.length > 0 && t.weekdays.length <= 7 && new Set(t.weekdays).size === t.weekdays.length && t.weekdays.every(day => Number.isInteger(day) && day >= 0 && day < 7)) {
            new Intl.DateTimeFormat('en', { timeZone: t.timeZone }).format();
            return { ...t, weekdays: [...t.weekdays].sort() };
        }
        throw new Error('Invalid schedule trigger. Use a valid time, interval or calendar rule.');
    }
    next(t: TimeTrigger, after: number, completedAt?: number): number | undefined {
        if (t.kind === 'once')
            return t.at > after ? t.at : undefined;
        if (t.kind === 'interval')
            return t.anchor > after ? t.anchor : t.anchor + (Math.floor((after - t.anchor) / t.everyMs) + 1) * t.everyMs;
        if (t.kind === 'after-completion')
            return completedAt === undefined ? undefined : completedAt + t.everyMs;
        const format = new Intl.DateTimeFormat('en-US', { timeZone: t.timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23' });
        const parts = (at: number) => Object.fromEntries(format.formatToParts(at).map(p => [p.type, p.value]));
        
        const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
        for (let at = Math.floor(after / 60000) * 60000 + 60000, end = after + 9 * 86400000; at <= end; at += 60000) {
            const p = parts(at);
            if (Number(p.hour) !== t.hour || Number(p.minute) !== t.minute || !t.weekdays.includes(days.indexOf(p.weekday))) continue;
            // A delayed dispatch must not select the second copy of a repeated local time.
            let repeated = false;
            for (let prior = at - 60000, endPrior = at - 26 * 3600000; prior >= endPrior; prior -= 60000) {
                const earlier = parts(prior);
                if (earlier.year === p.year && earlier.month === p.month && earlier.day === p.day && earlier.hour === p.hour && earlier.minute === p.minute) { repeated = true; break; }
            }
            if (!repeated) return at;
        }
        throw new Error('Could not calculate the next calendar occurrence.');
    }
}

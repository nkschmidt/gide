import { DatabaseSync } from 'node:sqlite';
import { TaskSchedule, ScheduleOccurrence } from '../../../common/schedule-service';
import { ScheduleStore } from './contracts';
export class SqliteSchedules implements ScheduleStore {
    private readonly db: DatabaseSync;
    constructor(file: string) { this.db = new DatabaseSync(file); this.db.exec(`PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS task_schedules(id TEXT PRIMARY KEY,revision INTEGER NOT NULL,body TEXT NOT NULL); CREATE TABLE IF NOT EXISTS schedule_occurrences(key TEXT PRIMARY KEY,body TEXT NOT NULL); CREATE TABLE IF NOT EXISTS schedule_dispatcher(id INTEGER PRIMARY KEY CHECK(id=1),owner TEXT NOT NULL,expires_at INTEGER NOT NULL);`); }
    all(): TaskSchedule[] { return this.db.prepare('SELECT body FROM task_schedules').all().map(row => JSON.parse(String(row.body))); }
    get(id: string): TaskSchedule { const row = this.db.prepare('SELECT body FROM task_schedules WHERE id=?').get(id); if (!row)
        throw new Error('Scheduled task not found.'); return JSON.parse(String(row.body)); }
    save(s: TaskSchedule, expected: number | null): TaskSchedule { const next = { ...s, version: (expected || 0) + 1 }; const result = expected === null ? this.db.prepare('INSERT OR IGNORE INTO task_schedules VALUES(?,?,?)').run(s.id, next.version, JSON.stringify(next)) : this.db.prepare('UPDATE task_schedules SET revision=?,body=? WHERE id=? AND revision=?').run(next.version, JSON.stringify(next), s.id, expected); if (result.changes !== 1)
        throw new Error('Schedule changed. Reload before saving.'); return next; }
    remove(id: string, revision: number): void { if (this.db.prepare('DELETE FROM task_schedules WHERE id=? AND revision=?').run(id, revision).changes !== 1)
        throw new Error('Schedule changed. Reload before removing.'); }
    occurrence(key: string): ScheduleOccurrence | undefined { const row = this.db.prepare('SELECT body FROM schedule_occurrences WHERE key=?').get(key); return row ? JSON.parse(String(row.body)) : undefined; }
    record(o: ScheduleOccurrence): void { this.db.prepare('INSERT INTO schedule_occurrences VALUES(?,?) ON CONFLICT(key) DO UPDATE SET body=excluded.body').run(o.key, JSON.stringify(o)); }
    lease(owner: string, now: number, until: number): boolean { return this.db.prepare('INSERT INTO schedule_dispatcher VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET owner=excluded.owner,expires_at=excluded.expires_at WHERE schedule_dispatcher.owner=excluded.owner OR schedule_dispatcher.expires_at<=?').run(owner, until, now).changes === 1; }
    release(owner: string): void { this.db.prepare('DELETE FROM schedule_dispatcher WHERE owner=?').run(owner); }
    close(): void { this.db.close(); }
}

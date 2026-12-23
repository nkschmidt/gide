import { ScheduleOccurrence, TaskSchedule } from '../../../common/schedule-service';
import { Task, TaskExecution } from '../../../common/task-service';
import { TaskStartRequest } from '../core/contracts';
/** Project preparation and engine launch never depend on the foreground workspace. */
export interface TaskStarter {
    start(request: TaskStartRequest): Promise<TaskExecution>;
    inspect(taskId: string): Task;
    executions(taskId: string): TaskExecution[];
}
export interface ScheduleStore {
    all(): TaskSchedule[];
    get(id: string): TaskSchedule;
    save(schedule: TaskSchedule, expectedRevision: number | null): TaskSchedule;
    remove(id: string, revision: number): void;
    occurrence(key: string): ScheduleOccurrence | undefined;
    record(occurrence: ScheduleOccurrence): void;
    lease(owner: string, now: number, until: number): boolean;
    release(owner: string): void;
}

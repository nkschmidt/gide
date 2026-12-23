import { TaskSnapshot } from './task-service';
export const ScheduleService = Symbol('ScheduleService');
export const ScheduleServicePath = '/services/governed-schedules';
export type TimeTrigger = {
    kind: 'once';
    at: number;
} | {
    kind: 'interval';
    everyMs: number;
    anchor: number;
} | {
    kind: 'after-completion';
    everyMs: number;
} | {
    kind: 'calendar';
    timeZone: string;
    hour: number;
    minute: number;
    weekdays: number[];
};
export interface ScheduleInput {
    approvals?:import('./execution-approvals').ExecutionApprovals;
    title: string;
    prompt: string;
    trigger: TimeTrigger;
    workflowId: string | null;
    enabled: boolean;
    misfire: 'run-once' | 'skip';
}
export interface TaskSchedule extends ScheduleInput {
    id: string;
    taskId: string;
    projectPath: string;
    revision: number;
    version: number;
    generation: number;
    createdAt: number;
    updatedAt: number;
    nextAt?: number;
    activeExecutionId?: string;
    last?: {
        executionId: string;
        state: string;
        at: number;
    };
    error?: string;
    source?: {
        taskId: string;
        executionId: string;
    };
}
export interface ScheduleOccurrence {
    key: string;
    scheduleId: string;
    scheduledFor: number;
    status: 'dispatching' | 'started' | 'skipped' | 'failed';
    executionId?: string;
    error?: string;
}
export interface ScheduleService {
    edit(project: string, id: string, requestKey: string): Promise<TaskSnapshot>;
    preview(project: string, trigger: TimeTrigger): Promise<number[]>;
    list(project: string, query?: string): Promise<TaskSchedule[]>;
    save(project: string, input: ScheduleInput, id?: string, revision?: number): Promise<TaskSchedule>;
    pause(project: string, id: string, revision: number, paused: boolean): Promise<TaskSchedule>;
    runNow(project: string, id: string): Promise<void>;
    remove(project: string, id: string, revision: number): Promise<void>;
    snapshot(project: string, id: string, executionId?: string): Promise<TaskSnapshot>;
    attention(): Promise<{
        projectPath: string;
        title: string;
        scheduleId: string;
        state: string;
    }[]>;
}

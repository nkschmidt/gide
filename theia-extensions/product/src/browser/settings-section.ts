import { injectable } from '@theia/core/shared/inversify';
import { Emitter } from '@theia/core/lib/common/event';
import { DisposableCollection } from '@theia/core/lib/common/disposable';
import * as React from '@theia/core/shared/react';
export type SettingsSectionId = 'model' | 'mcp' | 'tools' | 'environments' | 'voice' | 'telegram';
/** Settings sections own their state; one Settings widget owns navigation and disposal. */
@injectable()
export abstract class SettingsSectionController {
    protected readonly toDispose = new DisposableCollection();
    private readonly changed = new Emitter<void>();
    readonly onDidChange = this.changed.event;
    abstract readonly id: SettingsSectionId;
    abstract readonly label: string;
    constructor() { this.toDispose.push(this.changed); }
    protected update(): void { this.changed.fire(); }
    get isBusy(): boolean { return false; }
    activate(): void { }
    async canLeave(): Promise<boolean> { return true; }
    abstract render(): React.ReactNode;
    dispose(): void { this.toDispose.dispose(); }
}

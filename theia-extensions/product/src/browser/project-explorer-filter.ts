import { inject, injectable } from '@theia/core/shared/inversify';
import { FileNavigatorFilter } from '@theia/navigator/lib/browser/navigator-filter';
import { FileNavigatorPreferences } from '@theia/navigator/lib/common/navigator-preferences';
import { FileStatNode } from '@theia/filesystem/lib/browser';
import { hiddenProjectPath } from '../common/project-structure';
/** Project metadata is managed by IDE pages. Repository source files stay visible. */
@injectable()
export class ProjectExplorerFilter extends FileNavigatorFilter {
    constructor(@inject(FileNavigatorPreferences) preferences: FileNavigatorPreferences) { super(preferences); }
    protected override filterItem(item: { id: string }): boolean {
        const workspace = this.workspaceService.workspace?.resource;
        if (workspace?.path.base === 'project.theia-workspace' && FileStatNode.is(item)) {
            const relative = workspace.parent.relative(item.uri)?.toString();
            if (relative !== undefined && hiddenProjectPath(relative)) return false;
        }
        return super.filterItem(item);
    }
}

import * as React from '@theia/core/shared/react';
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import { ReactWidget } from '@theia/core/lib/browser/widgets/react-widget';
import { WidgetOpenHandler, WidgetOpenerOptions } from '@theia/core/lib/browser/widget-open-handler';
import { OpenerService, open } from '@theia/core/lib/browser/opener-service';
import URI from '@theia/core/lib/common/uri';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { ProjectDocument, ProjectDocumentService } from '../common/project-document-service';
import { chatLink } from '../common/chat-markdown';
import { ConversationBlocks } from './conversation-entry';
import { ProjectButton } from './project-button';
export interface ProjectDocumentOptions { project: string; path: string; }

@injectable()
export class ProjectDocumentWidget extends ReactWidget {
    static readonly ID = 'governed-ide:project-document';
    @inject(ProjectDocumentService) protected readonly documents: ProjectDocumentService;
    @inject(OpenerService) protected readonly opener: OpenerService;
    protected options?: ProjectDocumentOptions;
    protected document?: ProjectDocument;
    protected loading = false;
    protected error = '';
    configure(options: ProjectDocumentOptions): void {
        this.options = options; this.id = ProjectDocumentWidget.ID + ':' + JSON.stringify(options); this.title.label = options.path.split('/').pop() || 'Document'; this.title.closable = true; this.title.iconClass = 'codicon codicon-preview'; this.addClass('project-document-widget');
    }
    @postConstruct() protected initialize(): void {
        const timer = setInterval(() => { if (this.isVisible && !this.loading) void this.reload(); }, 2500);
        this.toDispose.push({ dispose: () => clearInterval(timer) });
    }
    async reload(): Promise<void> {
        if (!this.options || this.loading || this.isDisposed) return;
        this.loading = true;
        try { const document = await this.documents.read(this.options.project, this.options.path); if (!this.isDisposed && (document.revision !== this.document?.revision || this.error)) { this.document = document; this.error = ''; this.update(); } }
        catch (error) { if (!this.isDisposed) { this.error = error instanceof Error ? error.message : 'Could not load this document.'; this.update(); } }
        finally { this.loading = false; }
    }
    protected async follow(href: string): Promise<void> {
        const link = chatLink(href); if (!link || !this.options) return;
        try { await open(this.opener, link.kind === 'external' ? new URI(link.href) : new URI(this.options.project).withScheme('file').resolve(link.path)); }
        catch (error) { this.error = error instanceof Error ? error.message : 'Could not open this link.'; this.update(); }
    }
    protected render(): React.ReactNode {
        return <div className="project-document-view"><header><div><h2>{this.document?.title || this.options?.path}</h2><p>Read-only{this.document?.description ? ' · ' + this.document.description : ''}</p></div><ProjectButton variant="secondary" onClick={() => void this.reload()}>Refresh</ProjectButton></header>
            {this.error && <p className="project-document-error" role="alert">{this.error}</p>}
            {this.document ? <ConversationBlocks values={this.document.blocks} onLink={href => void this.follow(href)}/> : !this.error && <p>Loading document…</p>}
        </div>;
    }
}
@injectable()
export class ProjectDocumentOpenHandler extends WidgetOpenHandler<ProjectDocumentWidget> {
    readonly id = ProjectDocumentWidget.ID;
    @inject(WorkspaceService) protected readonly workspace: WorkspaceService;
    @inject(ProjectDocumentService) protected readonly documents: ProjectDocumentService;
    protected options(uri: URI): ProjectDocumentOptions | undefined {
        const root = this.workspace.workspace?.resource.parent, path = root?.relative(uri)?.toString();
        return root && uri.scheme === root.scheme && uri.authority === root.authority && path && !path.startsWith('../') ? { project: root.path.toString(), path } : undefined;
    }
    async canHandle(uri: URI): Promise<number> { const options = this.options(uri); if (!options) return 0; try { return await this.documents.canOpen(options.project, options.path) ? 200 : 0; } catch { return 0; } }
    protected createWidgetOptions(uri: URI): ProjectDocumentOptions { const options = this.options(uri); if (!options) throw new Error('Document is outside the current project.'); return options; }
    protected async doOpen(widget: ProjectDocumentWidget, uri: URI, options?: WidgetOpenerOptions): Promise<void> { await widget.reload(); await super.doOpen(widget, uri, options); }
}

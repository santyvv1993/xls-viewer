import * as vscode from 'vscode';
import { XlsDocument } from './document';
import { XlsBridge } from './xls-bridge';
import type { WorkbookData, HostMessage, WebViewMessage } from './protocol';

/**
 * Custom editor provider for .xls/.xlsx files.
 * Opens a WebView with the spreadsheet grid.
 */
export class XlsEditorProvider implements vscode.CustomEditorProvider<XlsDocument> {
  private static viewType = 'xls-viewer.xlsEditor';
  private readonly _onDidChangeCustomDocument = new vscode.EventEmitter<
    vscode.CustomDocumentEditEvent<XlsDocument>
  >();
  readonly onDidChangeCustomDocument = this._onDidChangeCustomDocument.event;

  constructor(private readonly context: vscode.ExtensionContext) {}

  /**
   * Called when VS Code needs to open a document.
   */
  async openCustomDocument(
    uri: vscode.Uri,
    openContext: { backupId?: string },
    _token: vscode.CancellationToken
  ): Promise<XlsDocument> {
    const doc = new XlsDocument(uri, openContext.backupId);
    return doc;
  }

  /**
   * Called when VS Code needs to show the editor for a document.
   */
  async resolveCustomEditor(
    document: XlsDocument,
    webviewPanel: vscode.WebviewPanel,
    _token: vscode.CancellationToken
  ): Promise<void> {
    // Configure WebView
    webviewPanel.webview.options = {
      enableScripts: true,
      localResourceRoots: [
        vscode.Uri.joinPath(this.context.extensionUri, 'out'),
        vscode.Uri.joinPath(this.context.extensionUri, 'media'),
      ],
    };

    // Set HTML content
    webviewPanel.webview.html = this.getHtml(webviewPanel.webview);

    // Handle messages from WebView
    webviewPanel.webview.onDidReceiveMessage(
      async (message: WebViewMessage) => {
        switch (message.type) {
          case 'editor-ready':
            await this.sendWorkbookData(webviewPanel, document);
            break;

          case 'save':
            await this.handleSave(webviewPanel, document, message.data);
            break;

          case 'export-json':
            await this.handleExportJson(document, message.data);
            break;

          case 'export-csv':
            await this.handleExportCsv(document, message.data);
            break;

          case 'dirty-changed':
            // The CustomDocument API marks dirty automatically via undo stack,
            // but we use this for the WebView to tell us about changes
            break;
        }
      },
      undefined,
      this.context.subscriptions
    );
  }

  // ─── Save handling ─────────────────────────────────────

  async saveDocument(
    document: XlsDocument,
    cancellation: vscode.CancellationToken
  ): Promise<void> {
    // Save is handled via the WebView's 'save' message.
    // VS Code's automatic save (Ctrl+S) triggers this callback,
    // but we rely on the WebView to send the latest data.
    // If the WebView isn't open, we skip (no changes possible).
  }

  async saveDocumentAs(
    document: XlsDocument,
    destination: vscode.Uri,
    cancellation: vscode.CancellationToken
  ): Promise<void> {
    // Not implemented for now — save only works on the original file
    throw new Error('Save As is not supported yet');
  }

  async revertDocument(
    document: XlsDocument,
    cancellation: vscode.CancellationToken
  ): Promise<void> {
    // Reload the document from disk
    // The WebView will need to be notified, but for now skip
  }

  async backupDocument(
    document: XlsDocument,
    context: vscode.CustomDocumentBackupContext,
    cancellation: vscode.CancellationToken
  ): Promise<vscode.CustomDocumentBackup> {
    // Simple backup — copy the file
    const dest = new vscode.Uri(context.destination);
    await document.bridge.writeWorkbook(
      await document.bridge.readWorkbook()
    );
    return { id: dest.toString(), delete: () => {} };
  }

  // ─── Private ───────────────────────────────────────────

  private async sendWorkbookData(
    webviewPanel: vscode.WebviewPanel,
    document: XlsDocument
  ): Promise<void> {
    try {
      const data = await document.bridge.readWorkbook();
      this.postMessage(webviewPanel, {
        type: 'load-workbook',
        data,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unknown error';
      vscode.window.showErrorMessage(`Failed to open file: ${msg}`);
    }
  }

  private async handleSave(
    webviewPanel: vscode.WebviewPanel,
    document: XlsDocument,
    data: WorkbookData
  ): Promise<void> {
    try {
      await document.bridge.writeWorkbook(data);
      this.postMessage(webviewPanel, { type: 'save-success' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unknown error';
      this.postMessage(webviewPanel, {
        type: 'save-error',
        data: { message: msg },
      });
    }
  }

  private async handleExportJson(
    document: XlsDocument,
    data: { sheetIndex: number; allSheets: boolean }
  ): Promise<void> {
    try {
      const wbData = await document.bridge.readWorkbook();
      const json = document.bridge.exportToJson(wbData, data.sheetIndex, data.allSheets);

      const uri = await vscode.window.showSaveDialog({
        filters: { 'JSON Files': ['json'] },
        defaultUri: vscode.Uri.file(
          document.uri.fsPath.replace(/\.(xls|xlsx)$/i, '.json')
        ),
      });

      if (uri) {
        const encoder = new TextEncoder();
        await vscode.workspace.fs.writeFile(uri, encoder.encode(json));
        vscode.window.showInformationMessage('Exported to JSON successfully');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unknown error';
      vscode.window.showErrorMessage(`Export failed: ${msg}`);
    }
  }

  private async handleExportCsv(
    document: XlsDocument,
    data: { sheetIndex: number }
  ): Promise<void> {
    try {
      const wbData = await document.bridge.readWorkbook();
      const csv = document.bridge.exportToCsv(wbData, data.sheetIndex);

      const uri = await vscode.window.showSaveDialog({
        filters: { 'CSV Files': ['csv'] },
        defaultUri: vscode.Uri.file(
          document.uri.fsPath.replace(/\.(xls|xlsx)$/i, '.csv')
        ),
      });

      if (uri) {
        const encoder = new TextEncoder();
        await vscode.workspace.fs.writeFile(uri, encoder.encode(csv));
        vscode.window.showInformationMessage('Exported to CSV successfully');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unknown error';
      vscode.window.showErrorMessage(`Export failed: ${msg}`);
    }
  }

  private postMessage(
    webviewPanel: vscode.WebviewPanel,
    message: HostMessage
  ): void {
    webviewPanel.webview.postMessage(message);
  }

  private getHtml(webview: vscode.Webview): string {
    // Get the webview JS bundle
    const scriptUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.context.extensionUri, 'out', 'webview.js')
    );

    const nonce = getNonce();

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
  <link rel="stylesheet" href="${webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'media', 'styles.css'))}">
  <style>
    body { margin: 0; padding: 0; overflow: hidden; font-family: var(--vscode-font-family); }
    #app { width: 100vw; height: 100vh; display: flex; flex-direction: column; }
    #toolbar { padding: 4px 8px; border-bottom: 1px solid var(--vscode-panel-border); display: flex; gap: 4px; align-items: center; background: var(--vscode-editor-background); }
    #toolbar button { background: var(--vscode-button-background); color: var(--vscode-button-foreground); border: none; padding: 4px 12px; cursor: pointer; border-radius: 2px; font-size: 12px; }
    #toolbar button:hover { background: var(--vscode-button-hoverBackground); }
    #toolbar .spacer { flex: 1; }
    #status { font-size: 11px; color: var(--vscode-descriptionForeground); padding: 0 8px; }
    #loading { display: none; position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%); text-align: center; color: var(--vscode-descriptionForeground); }
    #loading.active { display: block; }
    #error { display: none; padding: 16px; color: var(--vscode-errorForeground); background: var(--vscode-inputValidation-errorBackground); border: 1px solid var(--vscode-inputValidation-errorBorder); margin: 8px; border-radius: 4px; }
    #error.active { display: block; }
    #grid-container { flex: 1; position: relative; }
    #data-table { width: 100%; border-collapse: collapse; font-size: 12px; font-family: monospace; }
    #data-table th, #data-table td { border: 1px solid var(--vscode-panel-border); padding: 2px 6px; text-align: left; white-space: nowrap; min-width: 60px; }
    #data-table th { background: var(--vscode-editor-lineHighlightBackground); position: sticky; top: 0; z-index: 1; font-weight: 600; }
    .scroll-container { overflow: auto; height: 100%; }
  </style>
</head>
<body>
  <div id="app">
    <div id="toolbar">
      <button id="btn-save" disabled>💾 Save</button>
      <div class="spacer"></div>
      <span id="status">Ready</span>
    </div>
    <div id="loading" class="active">Loading file...</div>
    <div id="error"></div>
    <div id="grid-container">
      <div class="scroll-container" id="scroll-container">
        <table id="data-table"></table>
      </div>
    </div>
  </div>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
  }
}

function getNonce(): string {
  let text = '';
  const possible = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  for (let i = 0; i < 64; i++) {
    text += possible.charAt(Math.floor(Math.random() * possible.length));
  }
  return text;
}

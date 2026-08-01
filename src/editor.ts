import * as vscode from 'vscode';
import * as path from 'path';
import { XlsDocument } from './document';
import { XlsBridge } from './xls-bridge';
import { log, logError } from './logger';
import type { WorkbookData, HostMessage, WebViewMessage, SheetData } from './protocol';

// XSS data types for export data coming from the WebView
interface XssSheetData {
  name: string;
  rows: XssCellRow[] | Record<number, XssCellRow>;
  styles?: Record<string, unknown>;
  merges?: string[];
}

interface XssCellRow {
  cells: Record<number, { text: string; style?: number }>;
}

/** rows may arrive as array or as object keyed by row index */
function toRowArray(rows: XssCellRow[] | Record<number, XssCellRow>): XssCellRow[] {
  if (Array.isArray(rows)) return rows;
  return Object.keys(rows)
    .map(Number)
    .sort((a, b) => a - b)
    .map((k) => rows[k]);
}

/**
 * Custom editor provider for .xls/.xlsx files.
 * Opens a WebView with the spreadsheet grid.
 */
export class XlsEditorProvider implements vscode.CustomEditorProvider<XlsDocument> {
  public static viewType = 'xls-viewer.xlsEditor';
  private readonly _onDidChangeCustomDocument = new vscode.EventEmitter<
    vscode.CustomDocumentEditEvent<XlsDocument>
  >();
  readonly onDidChangeCustomDocument = this._onDidChangeCustomDocument.event;

  /** uri string → active WebView panel for that document */
  private readonly webviews = new Map<string, vscode.WebviewPanel>();
  /** uri string → resolver for a saveCustomDocument() call waiting on the WebView */
  private readonly pendingSaves = new Map<string, () => void>();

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
    console.log('[xls-viewer] resolveCustomEditor() for', document.uri.fsPath);
    log('resolveCustomEditor() for ' + document.uri.fsPath);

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
    log('WebView HTML set. Waiting for editor-ready...');

    // Track this panel for saveCustomDocument() lookups
    const uriKey = document.uri.toString();
    this.webviews.set(uriKey, webviewPanel);
    webviewPanel.onDidDispose(() => {
      this.webviews.delete(uriKey);
      this.pendingSaves.get(uriKey)?.();
      this.pendingSaves.delete(uriKey);
    });

    // Handle messages from WebView
    webviewPanel.webview.onDidReceiveMessage(
      async (message: WebViewMessage) => {
        log('📩 Message from WebView: ' + message.type);
        switch (message.type) {
          case 'editor-ready':
            await this.sendWorkbookData(webviewPanel, document);
            break;

          case 'save':
            await this.handleSave(webviewPanel, document, message.data);
            // Resolve any pending Ctrl+S from VS Code
            const resolveSave = this.pendingSaves.get(uriKey);
            if (resolveSave) {
              resolveSave();
              this.pendingSaves.delete(uriKey);
            }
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

          case 'webview-log':
            log(`[webview] ${message.data.message}`);
            break;

          case 'webview-error':
            logError(`[webview] ${message.data.message}`, message.data.error);
            break;
        }
      },
      undefined,
      this.context.subscriptions
    );
    log('onDidReceiveMessage handler registered');

    // Listen for VS Code theme changes and forward to WebView
    this.context.subscriptions.push(
      vscode.window.onDidChangeActiveColorTheme(() => {
        this.postMessage(webviewPanel, {
          type: 'theme-changed',
          data: {
            theme: vscode.window.activeColorTheme.kind === vscode.ColorThemeKind.Dark
              ? 'dark' : 'light',
          },
        });
      })
    );
  }

  // ─── Save handling (VS Code CustomEditorProvider API) ──
  // NOTE: these method names are mandated by the interface:
  // saveCustomDocument, saveCustomDocumentAs, revertCustomDocument,
  // backupCustomDocument. VS Code calls them by EXACTLY these names —
  // the old saveDocument/etc. names caused
  // "saveCustomDocument is not a function" on Ctrl+S.

  async saveCustomDocument(
    document: XlsDocument,
    cancellation: vscode.CancellationToken
  ): Promise<void> {
    const uriKey = document.uri.toString();
    const webview = this.webviews.get(uriKey);
    if (!webview) return; // nothing open → nothing to save

    // The WebView holds the live (edited) data. Ask it to send the
    // 'save' message, and resolve once the write actually completed.
    return new Promise<void>((resolve) => {
      this.pendingSaves.set(uriKey, resolve);
      this.postMessage(webview, { type: 'request-save' });
    });
  }

  async saveCustomDocumentAs(
    document: XlsDocument,
    destination: vscode.Uri,
    cancellation: vscode.CancellationToken
  ): Promise<void> {
    // Save As: copy current on-disk file to the new location.
    // (Live unsaved edits are not carried over — acceptable for now.)
    const fs = await import('fs');
    fs.copyFileSync(document.uri.fsPath, destination.fsPath);
  }

  async revertCustomDocument(
    document: XlsDocument,
    cancellation: vscode.CancellationToken
  ): Promise<void> {
    // Reload from disk and push fresh data to the WebView
    const webview = this.webviews.get(document.uri.toString());
    if (webview) {
      await this.sendWorkbookData(webview, document);
    }
  }

  async backupCustomDocument(
    document: XlsDocument,
    context: vscode.CustomDocumentBackupContext,
    cancellation: vscode.CancellationToken
  ): Promise<vscode.CustomDocumentBackup> {
    // Copy the on-disk file to the backup destination (crash recovery)
    const fs = await import('fs');
    fs.copyFileSync(document.uri.fsPath, context.destination.fsPath);
    return { id: context.destination.toString(), delete: () => {} };
  }

  // ─── Private ───────────────────────────────────────────

  private async sendWorkbookData(
    webviewPanel: vscode.WebviewPanel,
    document: XlsDocument
  ): Promise<void> {
    log('sendWorkbookData() parsing ' + document.uri.fsPath);
    try {
      const t0 = Date.now();
      const data = await document.bridge.readWorkbook();
      log(`✅ Parsed in ${Date.now() - t0}ms — ${data.sheets.length} sheet(s), ${data.fileName}`);
      this.postMessage(webviewPanel, {
        type: 'load-workbook',
        data,
      });
      log('📤 load-workbook sent to WebView');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unknown error';
      logError('readWorkbook failed', err);
      // Tell the WebView to stop loading and show the error (fixes infinite spinner)
      this.postMessage(webviewPanel, {
        type: 'show-error',
        data: { message: `No se pudo abrir el archivo: ${msg}` },
      });
      vscode.window.showErrorMessage(`xls-viewer: ${msg}`);
    }
  }

  private async handleSave(
    webviewPanel: vscode.WebviewPanel,
    document: XlsDocument,
    data: { sheets: SheetData[]; activeSheet: number }
  ): Promise<void> {
    try {
      // ── Save protection (2026-07-30) ──────────────────────────
      // SheetJS CE cannot write styles to legacy .xls (BIFF8), and
      // re-serializing destroys formatting. Never silently overwrite:
      //   .xls  → force "Save As .xlsx" (a new file; original untouched)
      //   .xlsx → ask before overwriting the original
      const ext = path.extname(document.uri.fsPath).toLowerCase();
      let targetPath = document.uri.fsPath;
      let savedAsCopy = false;

      if (ext === '.xls') {
        // BIFF8 legacy binary — SheetJS CE CANNOT write styles to this format.
        // Always save to a new .xlsx file; the original stays intact.
        const uri = await vscode.window.showSaveDialog({
          title: '⚠️ .xls (legacy) — guardar como .xlsx para preservar formato',
          defaultUri: vscode.Uri.file(
            document.uri.fsPath.replace(/\.xls$/i, '-edited.xlsx')
          ),
          filters: { 'Excel Workbook': ['xlsx'] },
        });
        if (!uri) {
          this.postMessage(webviewPanel, { type: 'save-cancelled' });
          return;
        }
        targetPath = uri.fsPath;
        savedAsCopy = true;
      } else {
        const choice = await vscode.window.showWarningMessage(
          '¿Sobrescribir el archivo original? El formato que xls-viewer no preserva se perderá en el archivo original.',
          { modal: true },
          'Sobrescribir original',
          'Guardar como...'
        );
        if (choice === undefined) {
          this.postMessage(webviewPanel, { type: 'save-cancelled' });
          return;
        }
        if (choice === 'Guardar como...') {
          const uri = await vscode.window.showSaveDialog({
            title: 'Guardar copia',
            defaultUri: document.uri,
            filters: { 'Excel Workbook': ['xlsx'], 'Excel 97-2004': ['xls'] },
          });
          if (!uri) {
            this.postMessage(webviewPanel, { type: 'save-cancelled' });
            return;
          }
          targetPath = uri.fsPath;
          savedAsCopy = true;
        }
      }

      await document.bridge.writeWorkbook(data, targetPath);
      this.postMessage(webviewPanel, { type: 'save-success' });
      if (savedAsCopy) {
        vscode.window.showInformationMessage(
          `Guardado en: ${path.basename(targetPath)} (el original no fue modificado)`
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unknown error';
      logError('writeWorkbook failed', err);
      this.postMessage(webviewPanel, {
        type: 'save-error',
        data: { message: msg },
      });
    }
  }

  private async handleExportJson(
    document: XlsDocument,
    data: { sheetIndex: number; allSheets: boolean; sheets: XssSheetData[] }
  ): Promise<void> {
    try {
      const json = JSON.stringify(data.sheets, null, 2);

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
    data: { sheetIndex: number; sheets: XssSheetData[] }
  ): Promise<void> {
    try {
      const sheet = data.sheets[data.sheetIndex] || data.sheets[0];
      if (!sheet) {
        vscode.window.showErrorMessage('No sheet to export');
        return;
      }

      const lines: string[] = [];
      const rowList = toRowArray(sheet.rows);
      rowList.forEach((row) => {
        const cols: string[] = [];
        const cells = row.cells || {};
        let maxKey = 0;
        for (const k of Object.keys(cells).map(Number)) {
          if (k > maxKey) maxKey = k;
        }
        for (let i = 0; i <= maxKey; i++) {
          const cell = cells[i];
          const val = cell?.text ?? '';
          if (val.includes(',') || val.includes('"') || val.includes('\n')) {
            cols.push(`"${val.replace(/"/g, '""')}"`);
          } else {
            cols.push(val);
          }
        }
        lines.push(cols.join(','));
      });

      const csv = lines.join('\n');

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

    // x-spreadsheet dist files (loaded separately, not bundled)
    const xssCssUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.context.extensionUri, 'media', 'xspreadsheet.css')
    );
    const xssJsUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.context.extensionUri, 'media', 'xspreadsheet.js')
    );

    const nonce = getNonce();

    // Inject VS Code theme info so the WebView can use CSS variables
    const themeKind = vscode.window.activeColorTheme.kind;
    const themeName = themeKind === vscode.ColorThemeKind.Dark ? 'dark' :
                      themeKind === vscode.ColorThemeKind.HighContrast ? 'high-contrast' : 'light';

    return `<!DOCTYPE html>
<html lang="en" data-vscode-theme="${themeName}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline' ${webview.cspSource}; script-src 'nonce-${nonce}'; img-src data:;">
  <link rel="stylesheet" href="${webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'media', 'styles.css'))}">
  <link rel="stylesheet" href="${xssCssUri}">
</head>
<body>
  <div id="app">
    <div id="toolbar">
      <button id="btn-save" disabled>💾 Save</button>
      <button id="btn-export-json" disabled>📄 Export JSON</button>
      <button id="btn-export-csv" disabled>📄 Export CSV</button>
      <label id="sheet-label" for="sheet-select">📑 Sheet:</label>
      <select id="sheet-select" disabled title="Select sheet">
        <option>Loading...</option>
      </select>
      <div class="spacer"></div>
      <span id="file-name"></span>
      <span id="status">Ready</span>
    </div>
    <div id="loading" class="active">
      <div class="spinner"></div>
      <span id="loading-text">Loading file...</span>
    </div>
    <div id="error">
      <div id="error-icon">⚠️</div>
      <div id="error-message"></div>
      <button id="btn-dismiss-error">×</button>
    </div>
    <div id="xss-container"></div>
  </div>

  <!-- Load x-spreadsheet before our bundle -->
  <script nonce="${nonce}" src="${xssJsUri}"></script>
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

import * as vscode from 'vscode';
import { XlsDocument } from './document';
import { log, logError } from './logger';
import type { HostMessage, WebViewMessage } from './protocol';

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
 * Custom editor provider for .xls files.
 * READ-ONLY: this extension is a viewer/consultation tool — the
 * original file is never modified. Uses CustomReadonlyEditorProvider
 * (no save/backup/revert methods needed).
 */
export class XlsEditorProvider implements vscode.CustomReadonlyEditorProvider<XlsDocument> {
  public static viewType = 'xls-viewer.xlsEditor';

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

    // Handle messages from WebView
    webviewPanel.webview.onDidReceiveMessage(
      async (message: WebViewMessage) => {
        log('📩 Message from WebView: ' + message.type);
        switch (message.type) {
          case 'editor-ready':
            await this.sendWorkbookData(webviewPanel, document);
            break;

          case 'export-json':
            await this.handleExportJson(document, message.data);
            break;

          case 'export-csv':
            await this.handleExportCsv(document, message.data);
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

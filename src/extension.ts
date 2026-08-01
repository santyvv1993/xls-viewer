import * as vscode from 'vscode';
import { XlsEditorProvider } from './editor';

/**
 * Activate the extension.
 */
export function activate(context: vscode.ExtensionContext): void {
  console.log('[xls-viewer] 🚀 activate() called');
  console.log('[xls-viewer]   extensionUri:', context.extensionUri.toString());

  try {
    const provider = new XlsEditorProvider(context);
    context.subscriptions.push(
      vscode.window.registerCustomEditorProvider(
        XlsEditorProvider.viewType,
        provider,
        {
          webviewOptions: {
            retainContextWhenHidden: true,
          },
        }
      )
    );
    console.log('[xls-viewer] ✅ CustomEditorProvider registered (viewType = ' + XlsEditorProvider.viewType + ')');
  } catch (err) {
    console.error('[xls-viewer] ❌ Failed to register provider:', err);
  }

  console.log('[xls-viewer] Extension activated');
}

/**
 * Deactivate the extension.
 */
export function deactivate(): void {
  console.log('[xls-viewer] Extension deactivated');
}

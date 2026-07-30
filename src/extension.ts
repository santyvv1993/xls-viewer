import * as vscode from 'vscode';
import { XlsEditorProvider } from './editor';

/**
 * Activate the extension.
 */
export function activate(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.window.registerCustomEditorProvider(
      XlsEditorProvider.viewType,
      new XlsEditorProvider(context),
      {
        webviewOptions: {
          retainContextWhenHidden: true,
        },
      }
    )
  );

  console.log('[xls-viewer] Extension activated');
}

/**
 * Deactivate the extension.
 */
export function deactivate(): void {
  console.log('[xls-viewer] Extension deactivated');
}

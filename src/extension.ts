import * as vscode from 'vscode';
import { XlsEditorProvider } from './editor';
import { log, logError, showOutput } from './logger';

/**
 * Activate the extension.
 */
export function activate(context: vscode.ExtensionContext): void {
  log('🚀 activate() called');
  log('  extensionUri: ' + context.extensionUri.toString());
  showOutput();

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
    log('✅ CustomEditorProvider registered (viewType = ' + XlsEditorProvider.viewType + ')');
  } catch (err) {
    logError('Failed to register provider', err);
  }

  log('Extension activated');
}

/**
 * Deactivate the extension.
 */
export function deactivate(): void {
  log('Extension deactivated');
}

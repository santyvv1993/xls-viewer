import * as vscode from 'vscode';

/**
 * Dedicated output channel — ALL logs go here.
 * View: Output panel → dropdown → "xls-viewer"
 */
export const outputChannel: vscode.OutputChannel = vscode.window.createOutputChannel('xls-viewer');

export function log(msg: string): void {
  outputChannel.appendLine(`[${new Date().toLocaleTimeString()}] ${msg}`);
}

export function logError(msg: string, err?: unknown): void {
  outputChannel.appendLine(`[${new Date().toLocaleTimeString()}] ❌ ${msg}`);
  if (err instanceof Error) {
    outputChannel.appendLine(`    ${err.stack || err.message}`);
  } else if (err !== undefined) {
    outputChannel.appendLine(`    ${String(err)}`);
  }
}

export function showOutput(): void {
  outputChannel.show(true);
}

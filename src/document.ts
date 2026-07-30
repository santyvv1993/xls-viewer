import * as vscode from 'vscode';
import { XlsBridge } from './xls-bridge';

/**
 * Represents one opened .xls/.xlsx document.
 * VS Code manages the lifecycle — we just hold the file path and parsed data.
 */
export class XlsDocument implements vscode.CustomDocument {
  public readonly bridge: XlsBridge;

  constructor(
    public readonly uri: vscode.Uri,
    public readonly backupId?: string
  ) {
    this.bridge = new XlsBridge(uri.fsPath);
  }

  dispose(): void {
    // No resources to clean up yet
  }
}

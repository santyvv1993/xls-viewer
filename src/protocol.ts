/**
 * Message protocol between Extension Host and WebView.
 * All communication uses postMessage with discriminated union types.
 */

// ─── Host → WebView ───────────────────────────────────────

export interface LoadWorkbookMessage {
  type: 'load-workbook';
  data: WorkbookData;
}

export interface ThemeChangedMessage {
  type: 'theme-changed';
  data: { theme: 'dark' | 'light' };
}

export interface SaveSuccessMessage {
  type: 'save-success';
}

export interface RequestSaveMessage {
  type: 'request-save';
}

export interface SaveCancelledMessage {
  type: 'save-cancelled';
}

export interface SaveErrorMessage {
  type: 'save-error';
  data: { message: string };
}

export interface ShowErrorMessage {
  type: 'show-error';
  data: { message: string };
}

export interface ShowLoadingMessage {
  type: 'show-loading';
  data: { message: string };
}

export interface HideLoadingMessage {
  type: 'hide-loading';
}

export type HostMessage =
  | LoadWorkbookMessage
  | ThemeChangedMessage
  | SaveSuccessMessage
  | RequestSaveMessage
  | SaveCancelledMessage
  | SaveErrorMessage
  | ShowErrorMessage
  | ShowLoadingMessage
  | HideLoadingMessage;

// ─── WebView → Host ───────────────────────────────────────

// Re-use the XSS format for export data to avoid duplicating types
interface XssSheetData {
  name: string;
  rows: XssCellRow[];
  styles?: Record<string, unknown>;
  merges?: string[];
}

interface XssCellRow {
  cells: Record<number, { text: string; style?: number }>;
}

export interface SaveMessage {
  type: 'save';
  data: { sheets: SheetData[]; activeSheet: number };
}

export interface ExportJsonMessage {
  type: 'export-json';
  data: { sheetIndex: number; allSheets: boolean; sheets: XssSheetData[] };
}

export interface ExportCsvMessage {
  type: 'export-csv';
  data: { sheetIndex: number; sheets: XssSheetData[] };
}

export interface EditorReadyMessage {
  type: 'editor-ready';
}

export interface WebViewLogMessage {
  type: 'webview-log';
  data: { message: string };
}

export interface WebViewErrorMessage {
  type: 'webview-error';
  data: { message: string; error?: string };
}

export interface DirtyChangedMessage {
  type: 'dirty-changed';
  data: { isDirty: boolean };
}

export type WebViewMessage =
  | SaveMessage
  | ExportJsonMessage
  | ExportCsvMessage
  | EditorReadyMessage
  | WebViewLogMessage
  | WebViewErrorMessage
  | DirtyChangedMessage;

// ─── Data Models ──────────────────────────────────────────

export interface WorkbookData {
  sheets: SheetData[];
  activeSheet: number;
  fileName: string;
  /** 'xls' (BIFF8) or 'xlsx' — drives format-specific behavior */
  originalFormat: 'xls' | 'xlsx';
  /** Per-sheet metadata preserved from the original file (column widths, etc.) */
  sheetMeta?: Record<number, SheetMeta>;
}

export interface SheetMeta {
  /** Column widths in pixels (col index → px) */
  colWidths?: Record<number, number>;
  /** Row heights in pixels (row index → px) */
  rowHeights?: Record<number, number>;
  /** Hidden columns (set of column indices) */
  hiddenCols?: number[];
  /** Hidden rows (set of row indices) */
  hiddenRows?: number[];
  /** Freeze-pane split (row, column counts) */
  freezeRows: number;
  freezeCols: number;
  /** Auto-filter range, e.g. "A1:Z100" */
  autoFilterRef?: string;
}

export interface SheetData {
  name: string;
  rows: CellData[][];
  merges: MergeRange[];
}

export interface CellData {
  value: string | number | boolean | null;
  /** Excel data type — SheetJS may return 'e' (error) or 'z' (empty) */
  type?: 's' | 'n' | 'b' | 'd' | 'e' | 'z';
  style?: CellStyle;
}

export interface CellStyle {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  color?: string;
  bgColor?: string;
  align?: 'left' | 'center' | 'right';
  valign?: 'top' | 'middle' | 'bottom';
  fontSize?: number;
  fontName?: string;
  border?: {
    top?: BorderStyle;
    bottom?: BorderStyle;
    left?: BorderStyle;
    right?: BorderStyle;
  };
  textWrap?: boolean;
  format?: string; // number format string
}

export interface BorderStyle {
  style: 'thin' | 'medium' | 'thick' | 'dashed' | 'dotted';
  color: string;
}

export interface MergeRange {
  row: number;
  col: number;
  rowspan: number;
  colspan: number;
}

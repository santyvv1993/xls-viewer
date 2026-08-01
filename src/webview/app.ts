/**
 * WebView entry point.
 * Runs inside the VS Code WebView (browser context).
 * Uses x-spreadsheet (loaded globally via media/xspreadsheet.js).
 * Communicates with the extension host via postMessage.
 */

// Acquire VS Code API
declare function acquireVsCodeApi(): {
  postMessage(message: unknown): void;
  getState(): unknown;
  setState(state: unknown): void;
};

const vscode = acquireVsCodeApi();

// ─── Types ───────────────────────────────────────────────

interface WorkbookData {
  sheets: SheetData[];
  activeSheet: number;
  fileName: string;
  originalFormat: 'xls' | 'xlsx';
  sheetMeta?: Record<number, {
    colWidths?: Record<number, number>;
    rowHeights?: Record<number, number>;
    hiddenCols?: number[];
    hiddenRows?: number[];
    freezeRows: number;
    freezeCols: number;
    autoFilterRef?: string;
  }>;
}

interface SheetData {
  name: string;
  rows: CellData[][];
  merges: MergeRange[];
}

interface CellData {
  value: string | number | boolean | null;
  type?: string;
  style?: CellStyle;
}

interface CellStyle {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  color?: string;
  bgColor?: string;
  align?: string;
  valign?: string;
  fontSize?: number;
  fontName?: string;
  textWrap?: boolean;
  border?: Record<string, { style: string; color: string }>;
}

interface MergeRange {
  row: number;
  col: number;
  rowspan: number;
  colspan: number;
}

// x-spreadsheet types (from the global)
interface XSSInstance {
  loadData(data: XSSSheetData[]): XSSInstance;
  getData(): XSSSheetData[];
  on(event: string, callback: (...args: unknown[]) => void): XSSInstance;
  cellText(row: number, col: number, text: string, sheet?: number): XSSInstance;
  freeze(row: number, col: number): XSSInstance;
  reRender(): XSSInstance;
}

interface XSSSheetData {
  name: string;
  rows: XSSCellRow[] | Record<number, XSSCellRow>;
  merges?: string[];
  styles?: Record<string, XSSCellStyleDef>;
}

interface XSSCellRow {
  cells: Record<number, XSSCellDef>;
}

interface XSSCellDef {
  text: string;
  style?: number;
  merge?: number[];
}

interface XSSCellStyleDef {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  color?: string;
  bgcolor?: string;
  align?: string;
  valign?: string;
  textwrap?: boolean;
  border?: XSSBorderDef;
  font?: { size?: number; name?: string };
}

interface XSSBorderDef {
  top?: string[];
  bottom?: string[];
  left?: string[];
  right?: string[];
}

// ─── State ───────────────────────────────────────────────

let currentData: WorkbookData | null = null;
let xssInstance: XSSInstance | null = null;
let isDirty = false;

// ─── Logging helper (shows in WebView DevTools AND forwards to host Output) ───

function log(...args: unknown[]): void {
  console.log('[xls-viewer-webview]', ...args);
  try {
    vscode.postMessage({
      type: 'webview-log',
      data: { message: args.map(String).join(' ') },
    });
  } catch {
    // ignore — host might not be ready yet
  }
}

// Capture uncaught errors and forward them to the host Output channel
window.addEventListener('error', (event: ErrorEvent) => {
  console.error('[xls-viewer-webview] Uncaught:', event.error || event.message);
  try {
    vscode.postMessage({
      type: 'webview-error',
      data: {
        message: `Uncaught: ${event.message} @ ${event.filename}:${event.lineno}`,
        error: event.error?.stack || event.error?.message || String(event.error),
      },
    });
  } catch {
    // ignore
  }
});

// Capture unhandled promise rejections too
window.addEventListener('unhandledrejection', (event: PromiseRejectionEvent) => {
  const reason = event.reason;
  console.error('[xls-viewer-webview] Unhandled rejection:', reason);
  try {
    vscode.postMessage({
      type: 'webview-error',
      data: {
        message: `Unhandled rejection: ${String(reason)}`,
        error: reason?.stack || reason?.message || String(reason),
      },
    });
  } catch {
    // ignore
  }
});

log('Script started');

// ─── DOM References ─────────────────────────────────────

function $(id: string): HTMLElement {
  // Accept both '$("#status")' and '$("status")'
  const cleanId = id.startsWith('#') ? id.substring(1) : id;
  const el = document.getElementById(cleanId);
  if (!el) throw new Error(`Element #${cleanId} not found`);
  return el;
}

const statusEl = $('#status');
const loadingEl = $('#loading');
const loadingText = $('#loading-text');
const errorEl = $('#error');
const errorMessage = $('#error-message');
const btnDismissError = $('#btn-dismiss-error') as HTMLButtonElement;
const fileNameEl = $('#file-name');
const btnSave = $('#btn-save') as HTMLButtonElement;
const btnExportJson = $('#btn-export-json') as HTMLButtonElement;
const btnExportCsv = $('#btn-export-csv') as HTMLButtonElement;
const sheetSelect = $('#sheet-select') as HTMLSelectElement;
const xssContainer = $('#xss-container');

log('DOM elements resolved. x_spreadsheet global:', typeof (window as unknown as Record<string, unknown>).x_spreadsheet);

// ─── Convert WorkbookData → x-spreadsheet format ────────

function toXSSFormat(data: WorkbookData): XSSSheetData[] {
  return data.sheets.map((sheet) => {
    const rows: XSSCellRow[] = [];
    const xssStyles: Record<string, XSSCellStyleDef> = {};
    let styleCounter = 0;

    sheet.rows.forEach((row) => {
      const cells: Record<number, XSSCellDef> = {};
      row.forEach((cell, colIdx) => {
        if (cell.value === null) return;

        const def: XSSCellDef = {
          text: String(cell.value),
        };

        // Convert style to x-spreadsheet format
        if (cell.style) {
          const s = cell.style;
          const xssStyle: XSSCellStyleDef = {};
          if (s.bold) xssStyle.bold = true;
          if (s.italic) xssStyle.italic = true;
          if (s.underline) xssStyle.underline = true;
          if (s.color) xssStyle.color = s.color;
          if (s.bgColor) xssStyle.bgcolor = s.bgColor;
          if (s.align) xssStyle.align = s.align;
          if (s.valign) xssStyle.valign = s.valign;
          if (s.textWrap) xssStyle.textwrap = true;
          if (s.fontSize || s.fontName) {
            xssStyle.font = {};
            if (s.fontSize) xssStyle.font.size = s.fontSize;
            if (s.fontName) xssStyle.font.name = s.fontName;
          }
          if (s.border) {
            const border: XSSBorderDef = {};
            for (const [side, b] of Object.entries(s.border)) {
              if (b.style) {
                border[side as keyof XSSBorderDef] = [b.style, b.color || '#000'];
              }
            }
            if (Object.keys(border).length > 0) xssStyle.border = border;
          }

          // x-spreadsheet expects style KEYS to be numeric strings ("0", "1", ...)
          // and cells to reference them by number, because it looks up
          // this.styles[cell.style] directly (Object.keys must resolve).
          // Using "s0"/"s1" keys with numeric refs → styles[0] is undefined → crash.
          const styleIdx = styleCounter++;
          xssStyles[String(styleIdx)] = xssStyle;
          def.style = styleIdx;
        }

        cells[colIdx] = def;
      });
      rows.push({ cells });
    });

    // Apply merges
    const mergeStrings: string[] = [];
    sheet.merges
      .filter((m) => m.row < rows.length && m.col < (rows[0]?.cells ? Object.keys(rows[0].cells).length : 0))
      .forEach((m) => {
        const startCol = String.fromCharCode(65 + m.col);
        const startRow = m.row + 1;
        const endCol = String.fromCharCode(65 + m.col + m.colspan - 1);
        const endRow = m.row + m.rowspan;
        mergeStrings.push(`${startCol}${startRow}:${endCol}${endRow}`);
      });

    return {
      name: sheet.name,
      rows,
      // NEVER pass undefined: x-spreadsheet's setData() calls
      // merges.setData(t.merges) and does t.map() — undefined would crash.
      styles: xssStyles,    // always an object (may be empty)
      merges: mergeStrings, // always an array (may be empty)
    };
  });
}

// ─── Sheet dropdown ↔ bottom-bar tabs sync ─────────────

let sheetSyncWired = false;

/**
 * Keeps the toolbar sheet <select> and x-spreadsheet's bottom-bar tabs
 * in sync in both directions. x-spreadsheet has no public API to switch
 * sheets, so we click its <li> tab elements programmatically.
 */
function setupSheetSync(): void {
  // Dropdown → tabs: user picks a sheet in the toolbar
  sheetSelect.onchange = () => {
    const name = sheetSelect.selectedOptions[0]?.textContent;
    if (!name) return;
    clickSheetTab(name);
  };

  // Tabs → dropdown: user clicks a tab in the bottom bar
  if (!sheetSyncWired) {
    sheetSyncWired = true;
    document.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      const li = target.closest('.x-spreadsheet-menu > li');
      if (li && li.textContent) {
        // Sync the dropdown selection with the clicked tab
        const idx = Array.from(sheetSelect.options).findIndex(
          (o) => o.textContent === li.textContent
        );
        if (idx >= 0) sheetSelect.selectedIndex = idx;
      }
    });
  }
}

function clickSheetTab(name: string): void {
  const items = document.querySelectorAll('.x-spreadsheet-menu > li');
  for (const li of Array.from(items)) {
    if (li.textContent === name) {
      (li as HTMLElement).click();
      return;
    }
  }
}

// ─── Load data into x-spreadsheet ──────────────────────

function loadIntoSpreadsheet(data: WorkbookData): void {
  log('loadIntoSpreadsheet() — sheets:', data.sheets?.length);
  currentData = data;

  // Clear container
  xssContainer.innerHTML = '';
  loadingEl.classList.remove('active');
  hideError();

  if (!data.sheets || data.sheets.length === 0) {
    statusEl.textContent = 'No sheets found';
    return;
  }

  // Create x-spreadsheet instance
  const xss = (window as unknown as Record<string, unknown>).x_spreadsheet;
  if (!xss) {
    log('❌ x_spreadsheet global is undefined');
    showError('x-spreadsheet library failed to load');
    return;
  }
  log('✅ x_spreadsheet global found, creating instance...');

  const xssData = toXSSFormat(data);

  // Inject sheet metadata: column widths, row heights, freeze, autofilter
  // (preserved from the original file via SheetJS !cols/!rows/!freeze/!autofilter)
  if (data.sheetMeta) {
    xssData.forEach((s, sIdx) => {
      const meta = data.sheetMeta?.[sIdx];
      if (!meta) return;

      // Column widths + hidden columns
      if (meta.colWidths || meta.hiddenCols?.length) {
        const cols: Record<number, Record<string, unknown>> = {};
        if (meta.colWidths) {
          Object.entries(meta.colWidths).forEach(([key, w]) => {
            cols[Number(key)] = { width: w };
          });
        }
        if (meta.hiddenCols) {
          meta.hiddenCols.forEach((c: number) => {
            cols[c] = { ...(cols[c] || {}), hidden: true };
          });
        }
        (s as any).cols = { ...cols, len: Object.keys(cols).length || 26 };
      }

      // Row heights + hidden rows
      if (meta.rowHeights || meta.hiddenRows?.length) {
        const rows: Record<number, Record<string, unknown>> = {};
        if (meta.rowHeights) {
          Object.entries(meta.rowHeights).forEach(([key, h]) => {
            rows[Number(key)] = { height: h };
          });
        }
        if (meta.hiddenRows) {
          meta.hiddenRows.forEach((r: number) => {
            rows[r] = { ...(rows[r] || {}), hidden: true };
          });
        }
        (s as any).rows = { ...rows, len: Object.keys(rows).length || (data.sheets[0]?.rows?.length || 20) };
      }

      // Auto-filter
      if (meta.autoFilterRef) {
        (s as any).autofilter = { ref: meta.autoFilterRef, filters: [], sort: null };
      }
    });
  }

  xssInstance = (xss as (el: HTMLElement | string, opts?: Record<string, unknown>) => XSSInstance)(
    xssContainer,
    {
      showBottomBar: true,
      row: { len: Math.max(data.sheets[0]?.rows?.length || 20, 20) },
      col: { len: 26 },
    }
  );

  // Load data
  xssInstance.loadData(xssData);

  // Apply freeze pane (from the ACTIVE sheet's metadata)
  const activeMeta = data.sheetMeta?.[data.activeSheet];
  if (activeMeta && (activeMeta.freezeRows > 0 || activeMeta.freezeCols > 0)) {
    try {
      xssInstance.freeze(activeMeta.freezeRows, activeMeta.freezeCols);
    } catch {
      // freeze is best-effort
    }
  }

  // Listen for changes → mark dirty
  xssInstance.on('change', () => {
    if (!isDirty) {
      isDirty = true;
      btnSave.disabled = false;
      statusEl.textContent = 'Unsaved changes';
      vscode.postMessage({ type: 'dirty-changed', data: { isDirty: true } });
    }
  });

  // Populate the sheet dropdown in the toolbar
  sheetSelect.innerHTML = '';
  data.sheets.forEach((s, idx) => {
    const opt = document.createElement('option');
    opt.value = String(idx);
    opt.textContent = s.name;
    if (idx === data.activeSheet) opt.selected = true;
    sheetSelect.appendChild(opt);
  });
  sheetSelect.disabled = data.sheets.length <= 1;
  setupSheetSync();

  // Update UI
  fileNameEl.textContent = data.fileName;
  const fmtTag = data.originalFormat === 'xls' ? '⚠️ .xls (legacy)' : '.xlsx';
  const totalRows = data.sheets.reduce((sum, s) => sum + s.rows.length, 0);
  const totalCols = data.sheets.reduce(
    (max, s) =>
      Math.max(
        max,
        s.rows.reduce((rowMax, r) => Math.max(rowMax, r.length), 0)
      ),
    0
  );
  statusEl.textContent = `${fmtTag} — ${data.sheets.length} sheet(s), ${totalRows} rows × ${totalCols} cols`;
  btnExportJson.disabled = false;
  btnExportCsv.disabled = false;
}

// ─── Save handler ───────────────────────────────────────

/**
 * x-spreadsheet's getData() may return sheet.rows as an ARRAY
 * ([{cells}, {cells}, ...]) or as an OBJECT keyed by row index
 * ({0: {cells}, 1: {cells}, ...}) depending on how the data was
 * loaded. Normalize to an array before processing.
 */
function toRowArray(rows: XSSCellRow[] | Record<number, XSSCellRow>): XSSCellRow[] {
  if (Array.isArray(rows)) return rows;
  return Object.keys(rows)
    .map(Number)
    .sort((a, b) => a - b)
    .map((k) => rows[k]);
}

/** Parse "A1:B2" or "A1" → MergeRange (0-based) */
function parseMergeRange(addr: string): MergeRange {
  const [start, end] = addr.split(':');
  const parseCell = (a: string): { row: number; col: number } => {
    const m = /^([A-Z]+)(\d+)$/.exec(a);
    if (!m) return { row: 0, col: 0 };
    let col = 0;
    for (const ch of m[1]) col = col * 26 + (ch.charCodeAt(0) - 64);
    return { row: parseInt(m[2], 10) - 1, col: col - 1 };
  };
  const s = parseCell(start);
  const e = parseCell(end || start);
  return {
    row: s.row,
    col: s.col,
    rowspan: e.row - s.row + 1,
    colspan: e.col - s.col + 1,
  };
}

function handleSave(): void {
  if (!xssInstance || !currentData) return;

  const xssData = xssInstance.getData();
  // Convert back to our format, preserving styles
  const sheets = xssData.map((s, sIdx) => {
    const rowList = toRowArray(s.rows);
    const rows: CellData[][] = [];
    const maxRowIdx = rowList.length;
    // Empty rows may be `undefined` entries (x-spreadsheet keeps them as
    // holes/sparse entries — see myliang/x-spreadsheet#99). Tolerate them.
    const maxColIdx = rowList.reduce((max, r) => {
      const keys = Object.keys(r?.cells || {}).map(Number);
      return Math.max(max, ...keys);
    }, 0);

    for (let ri = 0; ri < maxRowIdx; ri++) {
      const row: CellData[] = [];
      const cellRow = rowList[ri]?.cells || {};
      for (let ci = 0; ci <= maxColIdx; ci++) {
        const cell = cellRow[ci];
        if (cell) {
          // Preserve the ORIGINAL value's type when the text didn't change:
          // x-spreadsheet only exposes formatted text, so an untouched
          // number cell would otherwise be saved back as a string.
          const orig = currentData?.sheets?.[sIdx]?.rows?.[ri]?.[ci]?.value;
          let value: string | number | boolean = cell.text;
          if (orig !== undefined && orig !== null) {
            if (String(orig) === cell.text) {
              value = orig;
            } else if (
              typeof orig === 'number' &&
              cell.text.trim() !== '' &&
              !Number.isNaN(Number(cell.text))
            ) {
              value = Number(cell.text);
            }
          }
          const cellData: CellData = { value };

          // Extract style from x-spreadsheet's style index
          if (cell.style !== undefined && cell.style !== null && s.styles) {
            const xssStyle = s.styles[String(cell.style)];
            if (xssStyle) {
              const style: CellStyle = {};
              if (xssStyle.bold) style.bold = true;
              if (xssStyle.italic) style.italic = true;
              if (xssStyle.underline) style.underline = true;
              if (xssStyle.color) style.color = xssStyle.color;
              if (xssStyle.bgcolor) style.bgColor = xssStyle.bgcolor;
              if (xssStyle.align) style.align = xssStyle.align;
              if (xssStyle.valign) style.valign = xssStyle.valign;
              if (xssStyle.textwrap) style.textWrap = true;
              if (xssStyle.font) {
                if (xssStyle.font.size) style.fontSize = xssStyle.font.size;
                if (xssStyle.font.name) style.fontName = xssStyle.font.name;
              }
              if (xssStyle.border) {
                style.border = {};
                for (const [side, b] of Object.entries(xssStyle.border)) {
                  if (Array.isArray(b) && b.length >= 1) {
                    style.border[side] = { style: b[0] as string, color: b[1] || '#000000' };
                  }
                }
              }
              if (Object.keys(style).length > 0) cellData.style = style;
            }
          }

          row.push(cellData);
        } else {
          row.push({ value: null });
        }
      }
      rows.push(row);
    }

    // Extract merges from x-spreadsheet ("A1:B2" strings → MergeRange)
    const merges: MergeRange[] = (s.merges || []).map(parseMergeRange);

    return { name: s.name, rows, merges };
  });

  statusEl.textContent = 'Saving...';
  btnSave.disabled = true;

  vscode.postMessage({
    type: 'save',
    data: {
      sheets,
      activeSheet: 0,
    },
  });
}

// ─── Error / Loading display ────────────────────────────

function showError(message: string): void {
  errorMessage.textContent = message;
  errorEl.classList.add('active');
  loadingEl.classList.remove('active');
}

function hideError(): void {
  errorEl.classList.remove('active');
  errorMessage.textContent = '';
}

// ─── Loading ─────────────────────────────────────────────

function showLoading(message: string): void {
  loadingText.textContent = message;
  loadingEl.classList.add('active');
}

// ─── Message handler ─────────────────────────────────────

window.addEventListener('message', (event: MessageEvent) => {
  const msg = event.data;
  log('📩 Message from host:', msg.type);
  switch (msg.type) {
    case 'load-workbook':
      log('  → sheets:', msg.data?.sheets?.length, '| fileName:', msg.data?.fileName);
      loadIntoSpreadsheet(msg.data);
      break;

    case 'save-success':
      isDirty = false;
      btnSave.disabled = true;
      statusEl.textContent = 'Saved ✓';
      break;

    case 'save-cancelled':
      // User cancelled the save dialog — re-enable the button
      btnSave.disabled = false;
      statusEl.textContent = 'Save cancelled';
      break;

    case 'request-save':
      // VS Code called saveCustomDocument (Ctrl+S) — send our live data
      log('request-save received from host, sending save...');
      handleSave();
      break;

    case 'save-error':
      showError('Save failed: ' + msg.data.message);
      btnSave.disabled = false;
      break;

    case 'show-error':
      showError(msg.data.message);
      break;

    case 'show-loading':
      showLoading(msg.data.message);
      break;

    case 'hide-loading':
      loadingEl.classList.remove('active');
      break;

    case 'theme-changed':
      // x-spreadsheet uses its own theme; reload to refresh
      if (xssInstance && currentData) {
        xssInstance.reRender();
      }
      break;
  }
});

// ─── Error dismiss ──────────────────────────────────────

btnDismissError.addEventListener('click', hideError);

// ─── VS Code theme change detection ─────────────────────

// VS Code sends theme info via the data-vscode-theme attribute on <html>
// We also listen for the theme-changed message from the extension host
// x-spreadsheet renders in canvas, so theme is handled via CSS variables
function applyTheme(theme: 'dark' | 'light'): void {
  document.documentElement.setAttribute('data-vscode-theme', theme);
}

// ─── Button handlers ────────────────────────────────────

btnSave.addEventListener('click', handleSave);

btnExportJson.addEventListener('click', () => {
  if (!xssInstance || !currentData) return;
  const xssData = xssInstance.getData();
  const normalized = xssData.map((s) => ({ ...s, rows: toRowArray(s.rows) }));
  vscode.postMessage({
    type: 'export-json',
    data: { sheetIndex: 0, allSheets: true, sheets: normalized },
  });
});

btnExportCsv.addEventListener('click', () => {
  if (!xssInstance || !currentData) return;
  const xssData = xssInstance.getData();
  const normalized = xssData.map((s) => ({ ...s, rows: toRowArray(s.rows) }));
  vscode.postMessage({
    type: 'export-csv',
    data: { sheetIndex: 0, sheets: normalized },
  });
});

// ─── Initialize ──────────────────────────────────────────

// Tell the host the editor is ready
log('Sending editor-ready to host...');
vscode.postMessage({ type: 'editor-ready' });
log('editor-ready sent ✓');

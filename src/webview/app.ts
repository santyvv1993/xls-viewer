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
const btnExportJson = $('#btn-export-json') as HTMLButtonElement;
const btnExportCsv = $('#btn-export-csv') as HTMLButtonElement;
const sheetSelect = $('#sheet-select') as HTMLSelectElement;
const xssContainer = $('#xss-container');

log('DOM elements resolved. x_spreadsheet global:', typeof (window as unknown as Record<string, unknown>).x_spreadsheet);

// ─── x-spreadsheet format conversion ─────────────────────

/** 1-based column number → Excel column letter (1→'A', 27→'AA') */
function colToLetters(n: number): string {
  let s = '';
  while (n > 0) {
    n--;
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26);
  }
  return s;
}

function toXSSFormat(data: WorkbookData): XSSSheetData[] {
  return data.sheets.map((sheet) => {
    const rows: XSSCellRow[] = [];
    const xssStyles: Record<string, XSSCellStyleDef> = {};
    let styleCounter = 0;

    // ── Pre-allocate an "empty cell" style ──────────────
    // x-spreadsheet dark-theme default for cells w/o data
    // is a harsh black (#000). Create one shared style with
    // a softer dark gray so empty cells don't hurt the eyes,
    // without overriding cells that have real formatting.
    const emptyStyleId = styleCounter++;
    xssStyles[String(emptyStyleId)] = { bgcolor: '#2a2a2e' };

    // Determine the data column range (skip padding columns)
    let minCol = Infinity, maxCol = -1;
    sheet.rows.forEach((row) => {
      row.forEach((cell, ci) => {
        if (cell.value !== null) {
          if (ci < minCol) minCol = ci;
          if (ci > maxCol) maxCol = ci;
        }
      });
    });
    if (minCol === Infinity) minCol = 0;
    if (maxCol < 0) maxCol = 0;

    sheet.rows.forEach((row) => {
      const cells: Record<number, XSSCellDef> = {};
      row.forEach((cell, colIdx) => {
        if (cell.value === null) {
          // Fill empty cells within the data range with the
          // shared empty style, so they show as soft gray
          // instead of harsh black.
          if (colIdx >= minCol && colIdx <= maxCol) {
            cells[colIdx] = { text: '', style: emptyStyleId };
          }
          return;
        }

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

    // Apply merges — pass ALL merges unconditionally.
    // Filtering by rows[0].cells was buggy: merged title cells
    // in row 0 caused Object.keys().length=1, which rejected
    // every merge with col ≥ 1. x-spreadsheet handles invalid
    // merges gracefully, so no filter is needed.
    const mergeStrings: string[] = [];
    sheet.merges.forEach((m) => {
        const startCol = colToLetters(m.col + 1);
        const startRow = m.row + 1;
        const endCol = colToLetters(m.col + m.colspan);
        const endRow = m.row + m.rowspan;
        mergeStrings.push(`${startCol}${startRow}:${endCol}${endRow}`);

        // CRITICAL: x-spreadsheet renders merges by checking
        // cell.merge on each cell (getCellMerge → cell.merge).
        // The merges array is only for UI operations. Without
        // setting .merge on the top-left cell, the merge is
        // invisible even though it exists in the merges list.
        const topLeftRow = rows[m.row];
        if (topLeftRow) {
          const cell = topLeftRow.cells[m.col];
          if (cell) {
            // x-spreadsheet stores merge as [ADDITIONAL rows, ADDITIONAL cols]
            // (NOT total). A 1-row × 6-col merge → cell.merge = [0, 5].
            cell.merge = [m.rowspan - 1, m.colspan - 1];
          }
        }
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
      // IMPORTANT: merge into the EXISTING rows object that toXSSFormat()
      // built — it already contains all cell data. Overwriting s.rows
      // would destroy every cell and break merges.
      if (meta.rowHeights || meta.hiddenRows?.length) {
        const existingRows = (s.rows as Record<number, any>) || {};
        if (meta.rowHeights) {
          Object.entries(meta.rowHeights).forEach(([key, h]) => {
            const ri = Number(key);
            if (!existingRows[ri]) existingRows[ri] = {};
            existingRows[ri].height = h;
          });
        }
        if (meta.hiddenRows) {
          meta.hiddenRows.forEach((r: number) => {
            if (!existingRows[r]) existingRows[r] = {};
            existingRows[r].hidden = true;
          });
        }
      }

      // Auto-filter: pass the original filter range so
      // x-spreadsheet shows filter arrows on column headers.
      // With empty filters/sort, no filter is active on load.
      if (meta.autoFilterRef) {
        (s as any).autofilter = { ref: meta.autoFilterRef };
      }
    });
  }

  // ── Sanitize: guarantee every sheet has a merges array ──
  let badSheets = 0;
  xssData.forEach((s, i) => {
    const m = (s as any).merges;
    if (m === undefined) {
      badSheets++;
      log('⚠️ Sheet', i, 'merges is UNDEFINED, fixing...');
      (s as any).merges = [];
    } else if (!Array.isArray(m)) {
      badSheets++;
      log('⚠️ Sheet', i, 'merges is', typeof m, ', fixing...');
      (s as any).merges = [];
    }
  });
  log('🧹 Merges sanitization: fixed', badSheets, 'bad sheets');

  xssInstance = (xss as (el: HTMLElement | string, opts?: Record<string, unknown>) => XSSInstance)(
    xssContainer,
    {
      showBottomBar: true,
      mode: 'read',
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
  const fmtTag = '🔍 .xls (solo lectura)';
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

// ─── Helpers for exports ────────────────────────────────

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

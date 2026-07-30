/**
 * WebView entry point.
 * Runs inside the VS Code WebView (browser context).
 * Communicates with the extension host via postMessage.
 */

// Acquire VS Code API
declare function acquireVsCodeApi(): {
  postMessage(message: unknown): void;
  getState(): unknown;
  setState(state: unknown): void;
};

const vscode = acquireVsCodeApi();

// ─── Types (mirrored from protocol.ts for WebView use) ───

interface WorkbookData {
  sheets: SheetData[];
  activeSheet: number;
  fileName: string;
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
}

interface MergeRange {
  row: number;
  col: number;
  rowspan: number;
  colspan: number;
}

type HostMessage =
  | { type: 'load-workbook'; data: WorkbookData }
  | { type: 'theme-changed'; data: { theme: 'dark' | 'light' } }
  | { type: 'save-success' }
  | { type: 'save-error'; data: { message: string } }
  | { type: 'show-loading'; data: { message: string } }
  | { type: 'hide-loading' };

// ─── State ───────────────────────────────────────────────

let currentData: WorkbookData | null = null;
let isDirty = false;
const COL_LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

// ─── DOM References ─────────────────────────────────────

function $(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Element #${id} not found`);
  return el;
}

const table = $('#data-table') as HTMLTableElement;
const container = $('#scroll-container');
const statusEl = $('#status');
const loadingEl = $('#loading');
const errorEl = $('#error');
const btnSave = $('#btn-save') as HTMLButtonElement;

// ─── Render ──────────────────────────────────────────────

function renderTable(data: WorkbookData): void {
  currentData = data;

  // Clear existing
  table.innerHTML = '';

  const sheet = data.sheets[data.activeSheet];
  if (!sheet) {
    statusEl.textContent = 'No sheets found';
    return;
  }

  const maxRows = sheet.rows.length;
  const maxCols = sheet.rows.reduce((max, row) => Math.max(max, row.length), 0);
  if (maxRows === 0) {
    statusEl.textContent = 'Empty sheet';
    return;
  }

  // Header row
  const thead = table.createTHead();
  const headerRow = thead.insertRow();
  const corner = headerRow.insertCell();
  corner.textContent = '';
  corner.style.minWidth = '30px';
  corner.style.background = 'var(--vscode-editor-lineHighlightBackground)';

  for (let c = 0; c < maxCols; c++) {
    const th = document.createElement('th');
    th.textContent = COL_LETTERS[c % 26];
    headerRow.appendChild(th);
  }

  // Body
  const tbody = table.createTBody();
  for (let r = 0; r < maxRows; r++) {
    const row = tbody.insertRow();
    const rowHeader = row.insertCell();
    rowHeader.textContent = String(r + 1);
    rowHeader.style.background = 'var(--vscode-editor-lineHighlightBackground)';
    rowHeader.style.fontWeight = '600';
    rowHeader.style.fontSize = '11px';
    rowHeader.style.textAlign = 'center';
    rowHeader.style.minWidth = '30px';

    const cells = sheet.rows[r] || [];
    for (let c = 0; c < maxCols; c++) {
      const cell = document.createElement('td');
      const cellData = cells[c];
      if (cellData && cellData.value !== null) {
        cell.textContent = String(cellData.value);

        // Apply basic style
        if (cellData.style) {
          const s = cellData.style;
          if (s.bold) cell.style.fontWeight = 'bold';
          if (s.italic) cell.style.fontStyle = 'italic';
          if (s.color) cell.style.color = '#' + s.color;
          if (s.bgColor) cell.style.background = '#' + s.bgColor;
          if (s.align) cell.style.textAlign = s.align;
        }
      }
      row.appendChild(cell);
    }
  }

  statusEl.textContent = `${sheet.name} — ${maxRows} rows × ${maxCols} cols`;
  loadingEl.classList.remove('active');
  hideError();
}

// ─── Error display ──────────────────────────────────────

function showError(message: string): void {
  errorEl.textContent = message;
  errorEl.classList.add('active');
  loadingEl.classList.remove('active');
}

function hideError(): void {
  errorEl.classList.remove('active');
}

// ─── Loading ─────────────────────────────────────────────

function showLoading(message: string): void {
  loadingEl.textContent = message;
  loadingEl.classList.add('active');
}

function hideLoading(): void {
  loadingEl.classList.remove('active');
}

// ─── Message handler ─────────────────────────────────────

window.addEventListener('message', (event: MessageEvent<HostMessage>) => {
  const msg = event.data;
  switch (msg.type) {
    case 'load-workbook':
      renderTable(msg.data);
      break;

    case 'save-success':
      isDirty = false;
      btnSave.disabled = true;
      statusEl.textContent = 'Saved ✓';
      break;

    case 'save-error':
      showError('Save failed: ' + msg.data.message);
      break;

    case 'show-loading':
      showLoading(msg.data.message);
      break;

    case 'hide-loading':
      hideLoading();
      break;

    case 'theme-changed':
      // Theme is handled via CSS variables by VS Code
      break;
  }
});

// ─── Button handlers ────────────────────────────────────

btnSave.addEventListener('click', () => {
  if (!currentData) return;
  vscode.postMessage({
    type: 'save',
    data: {
      sheets: currentData.sheets.map((s) => ({
        name: s.name,
        rows: s.rows,
        merges: s.merges,
      })),
      activeSheet: currentData.activeSheet,
    },
  });
  statusEl.textContent = 'Saving...';
  btnSave.disabled = true;
});

// ─── Initialize ──────────────────────────────────────────

// Tell the host the editor is ready
vscode.postMessage({ type: 'editor-ready' });

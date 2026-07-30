/**
 * x-spreadsheet wrapper for use in VS Code WebView.
 *
 * We bundle the x-spreadsheet dist directly since its source ESM
 * has dependency resolution issues. The dist bundle sets
 * window.x_spreadsheet, so we reference it from there.
 */

// x-spreadsheet types
interface SpreadsheetInstance {
  loadData(data: SheetData[]): SpreadsheetInstance;
  getData(): SheetData[];
  on(event: string, callback: (...args: unknown[]) => void): SpreadsheetInstance;
  cellText(row: number, col: number, text: string, sheet?: number): SpreadsheetInstance;
  reRender(): SpreadsheetInstance;
}

interface SheetData {
  name: string;
  rows: CellRow[];
  merges?: string[];
  styles?: Record<string, CellStyleDef>;
}

interface CellRow {
  cells: Record<number, CellDef>;
}

interface CellDef {
  text: string;
  style?: number; // style index
  merge?: number[]; // [rowspan, colspan]
}

interface CellStyleDef {
  bold?: boolean;
  italic?: boolean;
  color?: string;
  bgcolor?: string;
  align?: string;
  valign?: string;
  textwrap?: boolean;
  border?: BorderDef;
  font?: { size?: number; name?: string };
}

interface BorderDef {
  top?: string[];
  bottom?: string[];
  left?: string[];
  right?: string[];
}

/**
 * Create an x-spreadsheet instance in the given container element.
 * The dist bundle exposes window.x_spreadsheet.
 */
export function createSpreadsheet(
  container: HTMLElement,
  options?: Record<string, unknown>
): SpreadsheetInstance {
  const xss = (window as unknown as Record<string, unknown>).x_spreadsheet;
  if (!xss) {
    throw new Error('x-spreadsheet not loaded. Make sure xspreadsheet.js is included in the page.');
  }
  // x_spreadsheet is: (selector_or_element, options) => SpreadsheetInstance
  return (xss as (el: HTMLElement | string, opts?: Record<string, unknown>) => SpreadsheetInstance)(
    container,
    { showBottomBar: true, ...options }
  );
}

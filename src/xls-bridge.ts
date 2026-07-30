/**
 * SheetJS bridge — reads and writes .xls/.xlsx files.
 * SheetJS is vendored from https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz
 *
 * Note: SheetJS does NOT execute formulas — they are returned as raw strings
 * (e.g., "=SUM(A1:A10)"). x-spreadsheet has its own limited formula engine.
 */
import * as XLSX from 'xlsx';
import * as fs from 'fs';
import * as path from 'path';
import type { WorkbookData, SheetData, CellData, MergeRange, CellStyle, BorderStyle } from './protocol';

export class XlsBridge {
  private wb: XLSX.WorkBook | null = null;

  constructor(private filePath: string) {}

  /**
   * Parse the file and return structured workbook data.
   */
  async readWorkbook(): Promise<WorkbookData> {
    const raw = fs.readFileSync(this.filePath);
    this.wb = XLSX.read(raw, {
      type: 'buffer',
      cellDates: true,
      cellStyles: true,
      cellNF: true, // number formats
    });

    const sheets: SheetData[] = [];
    this.wb.SheetNames.forEach((name) => {
      const sheet = this.wb!.Sheets[name];
      if (!sheet) return;

      const sheetData = this.parseSheet(sheet);
      sheets.push(sheetData);
    });

    return {
      sheets,
      activeSheet: 0,
      fileName: path.basename(this.filePath),
    };
  }

  /**
   * Write workbook data back to file.
   * Uses atomic write (temp file + rename) to prevent corruption.
   */
  async writeWorkbook(data: WorkbookData): Promise<void> {
    if (!this.wb) {
      throw new Error('No workbook loaded. Call readWorkbook() first.');
    }

    // Update sheet names and cell values
    data.sheets.forEach((sheetData, idx) => {
      const sheetName = this.wb!.SheetNames[idx];
      if (!sheetName) return;

      const ws = this.wb!.Sheets[sheetName];
      if (!ws) return;

      // Clear existing data
      for (const key of Object.keys(ws)) {
        if (key.startsWith('!')) continue; // keep sheet config keys
        delete ws[key];
      }

      // Write new cell data
      sheetData.rows.forEach((row, r) => {
        row.forEach((cell, c) => {
          if (cell.value === null || cell.value === undefined) return;
          const addr = XLSX.utils.encode_cell({ r, c });
          const cellRef: XLSX.CellObject = {
            t: cell.type || (typeof cell.value === 'number' ? 'n' : 's'),
            v: cell.value,
          };

          // Apply basic style if available (for .xlsx)
          if (cell.style) {
            cellRef.s = this.serializeStyle(cell.style);
          }

          ws[addr] = cellRef;
        });
      });

      // Calculate merge ranges
      if (sheetData.merges.length > 0) {
        ws['!merges'] = sheetData.merges.map((m) => ({
          s: { r: m.row, c: m.col },
          e: { r: m.row + m.rowspan - 1, c: m.col + m.colspan - 1 },
        }));
      }
    });

    // Determine format from file extension
    const ext = path.extname(this.filePath).toLowerCase();
    const bookType: XLSX.BookType =
      ext === '.xls' ? 'biff8' : 'xlsx';

    // Atomic write: write to temp file, then rename
    const tempPath = this.filePath + '.tmp';
    const opts: XLSX.WritingOptions = {
      bookType,
      type: 'buffer',
      cellStyles: bookType === 'xlsx',
    };

    const buffer = XLSX.write(this.wb, opts);
    fs.writeFileSync(tempPath, buffer);
    fs.renameSync(tempPath, this.filePath);
  }

  /**
   * Export sheet data to JSON.
   */
  exportToJson(data: WorkbookData, sheetIndex: number, allSheets: boolean): string {
    if (allSheets) {
      const result: Record<string, Record<string, unknown>[]> = {};
      data.sheets.forEach((sheet, idx) => {
        result[sheet.name] = this.sheetToJson(sheet);
      });
      return JSON.stringify(result, null, 2);
    }

    const sheet = data.sheets[sheetIndex];
    if (!sheet) throw new Error(`Sheet index ${sheetIndex} out of range`);
    return JSON.stringify(this.sheetToJson(sheet), null, 2);
  }

  /**
   * Export sheet data to CSV.
   */
  exportToCsv(data: WorkbookData, sheetIndex: number): string {
    const sheet = data.sheets[sheetIndex];
    if (!sheet) throw new Error(`Sheet index ${sheetIndex} out of range`);

    const lines: string[] = [];
    // Determine max columns
    let maxCols = 0;
    sheet.rows.forEach((row) => {
      if (row.length > maxCols) maxCols = row.length;
    });

    // Generate header row
    const headers: string[] = [];
    for (let c = 0; c < maxCols; c++) {
      const col = String.fromCharCode(65 + (c % 26));
      headers.push(col);
    }
    lines.push(headers.join(','));

    // Generate data rows
    sheet.rows.forEach((row) => {
      const values = row.map((cell) => {
        const val = cell.value?.toString() ?? '';
        // Escape CSV values
        if (val.includes(',') || val.includes('"') || val.includes('\n')) {
          return `"${val.replace(/"/g, '""')}"`;
        }
        return val;
      });
      // Pad with empty strings to match maxCols
      while (values.length < maxCols) values.push('');
      lines.push(values.join(','));
    });

    return lines.join('\n');
  }

  // ─── Private Helpers ─────────────────────────────────────

  private parseSheet(sheet: XLSX.WorkSheet): SheetData {
    const ref = sheet['!ref'];
    if (!ref) {
      return { name: sheet.name || 'Sheet', rows: [], merges: [] };
    }

    const range = XLSX.utils.decode_range(ref);
    const rows: CellData[][] = [];

    // Parse merges
    const merges: MergeRange[] = (sheet['!merges'] || []).map((m) => ({
      row: m.s.r,
      col: m.s.c,
      rowspan: m.e.r - m.s.r + 1,
      colspan: m.e.c - m.s.c + 1,
    }));

    for (let r = range.s.r; r <= range.e.r; r++) {
      const row: CellData[] = [];
      for (let c = range.s.c; c <= range.e.c; c++) {
        const addr = XLSX.utils.encode_cell({ r, c });
        const cell = sheet[addr];

        if (!cell) {
          row.push({ value: null });
          continue;
        }

        const cellData: CellData = {
          value: cell.w ?? cell.v ?? null,
          type: cell.t,
        };

        // Extract style if available
        if (cell.s) {
          cellData.style = this.parseStyle(cell.s);
        }

        row.push(cellData);
      }
      rows.push(row);
    }

    return { name: this.wb!.SheetNames[this.getSheetIndex(sheet)] || 'Sheet', rows, merges };
  }

  private getSheetIndex(sheet: XLSX.WorkSheet): number {
    for (let i = 0; i < (this.wb?.SheetNames.length || 0); i++) {
      if (this.wb!.Sheets[this.wb!.SheetNames[i]] === sheet) return i;
    }
    return 0;
  }

  private parseStyle(s: XLSX.CellStyle): CellData['style'] {
    const style: CellData['style'] = {};

    if (s.font) {
      if (s.font.bold) style.bold = true;
      if (s.font.italic) style.italic = true;
      if (s.font.underline) style.underline = true;
      if (s.font.color && typeof s.font.color === 'object' && 'rgb' in s.font.color) {
        style.color = (s.font.color as { rgb: string }).rgb;
      }
      if (typeof s.font.sz === 'number') style.fontSize = s.font.sz;
      if (s.font.name) style.fontName = s.font.name;
    }

    if (s.fill) {
      const fill = s.fill as { fgColor?: { rgb?: string } };
      if (fill.fgColor?.rgb) {
        style.bgColor = fill.fgColor.rgb;
      }
    }

    if (s.alignment) {
      if (s.alignment.horizontal) style.align = s.alignment.horizontal as CellData['style']['align'];
      if (s.alignment.vertical) style.valign = s.alignment.vertical as CellData['style']['valign'];
      if (s.alignment.wrapText) style.textWrap = true;
    }

    if (s.border) {
      const border: CellStyle['border'] = {};
      const sides: Array<'top' | 'bottom' | 'left' | 'right'> = ['top', 'bottom', 'left', 'right'];
      for (const side of sides) {
        const b = s.border[side];
        if (b && b.style) {
          border[side] = {
            style: b.style as BorderStyle['style'],
            color: (b.color as { rgb?: string })?.rgb || '#000000',
          };
        }
      }
      if (Object.keys(border).length > 0) style.border = border;
    }

    return style;
  }

  private serializeStyle(style: CellData['style']): XLSX.CellStyle {
    const s: XLSX.CellStyle = {};

    if (style.bold || style.italic || style.underline || style.fontSize || style.fontName) {
      s.font = {};
      if (style.bold) s.font.bold = true;
      if (style.italic) s.font.italic = true;
      if (style.underline) s.font.underline = true;
      if (style.fontSize) s.font.sz = style.fontSize;
      if (style.fontName) s.font.name = style.fontName;
      if (style.color) s.font.color = { rgb: style.color };
    }

    if (style.bgColor) {
      s.fill = { fgColor: { rgb: style.bgColor } };
    }

    if (style.align || style.valign || style.textWrap) {
      s.alignment = {};
      if (style.align) s.alignment.horizontal = style.align;
      if (style.valign) s.alignment.vertical = style.valign;
      if (style.textWrap) s.alignment.wrapText = true;
    }

    return s;
  }

  private sheetToJson(sheet: SheetData): Record<string, unknown>[] {
    const headerLabels: string[] = [];
    if (sheet.rows.length > 0) {
      for (let c = 1; c <= 26; c++) {
        headerLabels.push(String.fromCharCode(64 + c));
      }
    }

    return sheet.rows.map((row) => {
      const obj: Record<string, unknown> = {};
      const maxCol = Math.min(row.length, 26);
      for (let c = 0; c < maxCol; c++) {
        obj[headerLabels[c]] = row[c]?.value ?? null;
      }
      return obj;
    });
  }
}

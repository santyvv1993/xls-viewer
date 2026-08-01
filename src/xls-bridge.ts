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
  async writeWorkbook(data: { sheets: SheetData[] }): Promise<void> {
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

  /**
   * SheetJS 0.20.x types don't export a CellStyle type (cell.s is `any`).
   * We model the shape we actually read/write here.
   */
  private static readonly STYLE_SIDES = ['top', 'bottom', 'left', 'right'] as const;

  private parseStyle(s: Record<string, any>): CellStyle | undefined {
    const style: CellStyle = {};
    const font = s.font as Record<string, any> | undefined;
    if (font) {
      if (font.bold) style.bold = true;
      if (font.italic) style.italic = true;
      if (font.underline) style.underline = true;
      if (font.color && typeof font.color === 'object' && 'rgb' in font.color) {
        style.color = (font.color as { rgb: string }).rgb;
      }
      if (typeof font.sz === 'number') style.fontSize = font.sz;
      if (font.name) style.fontName = font.name;
    }

    const fill = s.fill as { fgColor?: { rgb?: string } } | undefined;
    if (fill?.fgColor?.rgb) {
      style.bgColor = fill.fgColor.rgb;
    }

    const alignment = s.alignment as Record<string, any> | undefined;
    if (alignment) {
      if (alignment.horizontal) style.align = alignment.horizontal as CellStyle['align'];
      if (alignment.vertical) style.valign = alignment.vertical as CellStyle['valign'];
      if (alignment.wrapText) style.textWrap = true;
    }

    const border: CellStyle['border'] = {};
    const sheetBorder = s.border as Record<string, any> | undefined;
    if (sheetBorder) {
      for (const side of XlsBridge.STYLE_SIDES) {
        const b = sheetBorder[side];
        if (b && b.style) {
          border[side] = {
            style: b.style as BorderStyle['style'],
            color: (b.color as { rgb?: string })?.rgb || '#000000',
          };
        }
      }
      if (Object.keys(border).length > 0) style.border = border;
    }

    return Object.keys(style).length > 0 ? style : undefined;
  }

  private serializeStyle(style: CellStyle): Record<string, any> {
    const s: Record<string, any> = {};

    if (style.bold || style.italic || style.underline || style.fontSize || style.fontName) {
      const font: Record<string, any> = {};
      if (style.bold) font.bold = true;
      if (style.italic) font.italic = true;
      if (style.underline) font.underline = true;
      if (style.fontSize) font.sz = style.fontSize;
      if (style.fontName) font.name = style.fontName;
      if (style.color) font.color = { rgb: style.color };
      s.font = font;
    }

    if (style.bgColor) {
      s.fill = { fgColor: { rgb: style.bgColor } };
    }

    if (style.align || style.valign || style.textWrap) {
      const alignment: Record<string, any> = {};
      if (style.align) alignment.horizontal = style.align;
      if (style.valign) alignment.vertical = style.valign;
      if (style.textWrap) alignment.wrapText = true;
      s.alignment = alignment;
    }

    return s;
  }
}

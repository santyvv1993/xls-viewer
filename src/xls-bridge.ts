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
import type { WorkbookData, SheetData, SheetMeta, CellData, MergeRange, CellStyle, BorderStyle } from './protocol';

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
    const sheetMeta: Record<number, SheetMeta> = {};
    this.wb.SheetNames.forEach((name, sIdx) => {
      const sheet = this.wb!.Sheets[name];
      if (!sheet) return;

      const sheetData = this.parseSheet(sheet);
      sheets.push(sheetData);

      // Extract column widths, row heights, freeze, autofilter
      const meta: SheetMeta = { freezeRows: 0, freezeCols: 0 };

      if (sheet['!cols']) {
        const cw: Record<number, number> = {};
        const hiddenC: number[] = [];
        (sheet['!cols'] as Record<string, any>[]).forEach((col, i) => {
          if (col?.wpx) cw[i] = col.wpx;
          if (col?.hidden) hiddenC.push(i);
        });
        if (Object.keys(cw).length > 0) meta.colWidths = cw;
        if (hiddenC.length > 0) meta.hiddenCols = hiddenC;
      }

      if (sheet['!rows']) {
        const rh: Record<number, number> = {};
        const hiddenR: number[] = [];
        (sheet['!rows'] as Record<string, any>[]).forEach((row, i) => {
          if (row?.hpx) rh[i] = row.hpx;
          if (row?.hidden) hiddenR.push(i);
        });
        if (Object.keys(rh).length > 0) meta.rowHeights = rh;
        if (hiddenR.length > 0) meta.hiddenRows = hiddenR;
      }

      // Freeze: SheetJS stores it as string "A2" or {r, c} or {xSplit, ySplit}
      const freeze = sheet['!freeze'] || sheet['!splits'];
      if (freeze) {
        if (typeof freeze === 'string') {
          // "A2" format
          const m = /^([A-Z]+)(\d+)$/.exec(freeze);
          if (m) {
            let col = 0;
            for (const ch of m[1]) col = col * 26 + (ch.charCodeAt(0) - 64);
            meta.freezeCols = col - 1;
            meta.freezeRows = parseInt(m[2], 10) - 1;
          }
        } else if (typeof freeze === 'object') {
          meta.freezeRows = (freeze as any).r || (freeze as any).ySplit || 0;
          meta.freezeCols = (freeze as any).c || (freeze as any).xSplit || 0;
        }
      }

      // AutoFilter
      const af = sheet['!autofilter'] as any;
      if (af?.ref) {
        meta.autoFilterRef = af.ref;
      }

      sheetMeta[sIdx] = meta;
    });

    return {
      sheets,
      activeSheet: 0,
      fileName: path.basename(this.filePath),
      originalFormat: path.extname(this.filePath).toLowerCase() === '.xls' ? 'xls' : 'xlsx',
      sheetMeta,
    };
  }

  /**
   * Write workbook data back to file.
   *
   * IMPORTANT (2026-07-30): this does an INCREMENTAL update of each
   * worksheet instead of clearing and rebuilding it. Clearing destroyed
   * all formatting (colors, fonts, borders, column widths, number
   * formats) because SheetJS re-serializes the whole file — and for
   * BIFF8 (.xls) the community edition does not write styles at all.
   *
   * Strategy: for every cell the WebView sends, we update the value in
   * the ORIGINAL worksheet object (which keeps its parsed style `s`).
   * Cells the WebView reports as empty/null are deleted (user cleared
   * them). Cells outside the sent range are left untouched.
   *
   * Uses atomic write (temp file + rename) to prevent corruption.
   */
  async writeWorkbook(data: { sheets: SheetData[] }, targetPath?: string): Promise<void> {
    if (!this.wb) {
      throw new Error('No workbook loaded. Call readWorkbook() first.');
    }

    // Update sheet names and cell values (incremental, preserves styles)
    data.sheets.forEach((sheetData, idx) => {
      const sheetName = this.wb!.SheetNames[idx];
      if (!sheetName) return;

      const ws = this.wb!.Sheets[sheetName];
      if (!ws) return;

      // Index of every cell coordinate the WebView sent us, plus its value.
      // Sentinel: use a Map<"r,c", CellData> and treat undefined as "cleared".
      const sent = new Map<string, SheetData['rows'][number][number]>();
      sheetData.rows.forEach((row, r) => {
        row.forEach((cell, c) => {
          sent.set(`${r},${c}`, cell);
        });
      });

      // 1) Delete cells the user cleared (present in sent map as null/undefined)
      for (const [key, cell] of sent) {
        if (cell.value === null || cell.value === undefined) {
          const [dr, dc] = key.split(',').map(Number);
          delete ws[XLSX.utils.encode_cell({ r: dr, c: dc })];
        }
      }

      // 2) Upsert sent cells that have a value
      for (const [key, cell] of sent) {
        if (cell.value === null || cell.value === undefined) continue;
        const [r, c] = key.split(',').map(Number);
        const addr = XLSX.utils.encode_cell({ r, c });
        const existing = ws[addr] as XLSX.CellObject | undefined;

        const cellRef: XLSX.CellObject = {
          t: cell.type
            || (typeof cell.value === 'number' ? 'n'
              : typeof cell.value === 'boolean' ? 'b'
                : 's'),
          v: cell.value,
        };

        // Preserve the original style if the cell already had one
        if (existing?.s && !cell.style) {
          cellRef.s = existing.s;
        } else if (cell.style) {
          cellRef.s = this.serializeStyle(cell.style);
        }
        // Preserve the original number format when present
        if (existing?.z) {
          cellRef.z = existing.z;
        }

        ws[addr] = cellRef;
      }

      // 3) Update the used range (!ref) to cover the sent grid
      const maxR = sheetData.rows.length > 0 ? sheetData.rows.length - 1 : 0;
      const maxC = sheetData.rows.reduce((m, row) => Math.max(m, row.length - 1), 0);
      const ref = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: maxR, c: maxC } });
      ws['!ref'] = ref;

      // 4) Merges: replace with the ones the WebView sent (preserves
      //    merges from the original because x-spreadsheet round-trips them)
      if (sheetData.merges.length > 0) {
        ws['!merges'] = sheetData.merges.map((m) => ({
          s: { r: m.row, c: m.col },
          e: { r: m.row + m.rowspan - 1, c: m.col + m.colspan - 1 },
        }));
      } else {
        delete ws['!merges'];
      }
    });

    // Determine format from target extension (defaults to original)
    const dest = targetPath ?? this.filePath;
    const ext = path.extname(dest).toLowerCase();
    const bookType: XLSX.BookType =
      ext === '.xls' ? 'biff8' : 'xlsx';

    // Atomic write: write to temp file, then rename
    const tempPath = dest + '.tmp';
    const opts: XLSX.WritingOptions = {
      bookType,
      type: 'buffer',
      cellStyles: bookType === 'xlsx',
    };

    const buffer = XLSX.write(this.wb, opts);
    fs.writeFileSync(tempPath, buffer);
    fs.renameSync(tempPath, dest);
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
      // ── Column alignment fix ───────────────────────────────
      // If the SheetJS range starts at a column other than A
      // (e.g. "B1:N37"), we must preserve the column offset so
      // that column B stays at position 1, not 0. Otherwise the
      // grid shifts left and all merges/headers are misaligned.
      for (let pad = 0; pad < range.s.c; pad++) {
        row.push({ value: null });
      }
      for (let c = range.s.c; c <= range.e.c; c++) {
        const addr = XLSX.utils.encode_cell({ r, c });
        const cell = sheet[addr];

        if (!cell) {
          row.push({ value: null });
          continue;
        }

        const cellData: CellData = {
          value: this.formatCellValue(cell),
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

    // ── Post-process: merge centering ──────────────────────────
    // SheetJS CE for BIFF8 (.xls) does NOT export alignment
    // information (horizontal/vertical). Merged cells in Excel are
    // almost always centered — "Combinar y Centrar" is the default
    // operation. Apply centering heuristically to every merge's
    // top-left cell so the text appears where users expect it.
    if (sheet['!merges']) {
      for (const m of sheet['!merges']) {
        const mr = m.s.r;
        const mc = m.s.c;
        // Ensure the row & cell slots exist
        while (rows.length <= mr) rows.push([]);
        const row = rows[mr];
        while (row.length <= mc) row.push({ value: null });
        const cell = row[mc];
        if (!cell.style) cell.style = {};
        if (!cell.style.align) cell.style.align = 'center';
        if (!cell.style.valign) cell.style.valign = 'middle';
      }
    }

    return { name: this.wb!.SheetNames[this.getSheetIndex(sheet)] || 'Sheet', rows, merges };
  }

  private getSheetIndex(sheet: XLSX.WorkSheet): number {
    for (let i = 0; i < (this.wb?.SheetNames.length || 0); i++) {
      if (this.wb!.Sheets[this.wb!.SheetNames[i]] === sheet) return i;
    }
    return 0;
  }

  private static readonly STYLE_SIDES = ['top', 'bottom', 'left', 'right'] as const;

  /**
   * Format a cell value for display.
   * Dates get DD/MM/YYYY format; everything else uses the
   * already-formatted w (or raw v as fallback).
   */
  private formatCellValue(cell: XLSX.CellObject): string | number | boolean | null {
    // Date cells: cellDates:true gives us a Date in cell.v
    if (cell.t === 'd' && cell.v instanceof Date) {
      const d = cell.v as Date;
      const dd = String(d.getUTCDate()).padStart(2, '0');
      const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
      const yyyy = d.getUTCFullYear();
      return `${dd}/${mm}/${yyyy}`;
    }
    return (cell.w ?? (cell.v instanceof Date ? cell.v.toISOString().slice(0, 10) : cell.v)) ?? null;
  }

  /**
   * Parse cell style from SheetJS.
   *
   * CRITICAL: SheetJS stores cell styles DIFFERENTLY depending on format:
   *   XLSX  → nested:   s = { font: {bold:true}, fill: {fgColor:{rgb}}, alignment: {...}, border: {...} }
   *   XLS   → flattened: s = { bold:true, fgColor:{rgb}, horizontal:"center", ... }
   *
   * This parser handles both formats by falling back from nested to flat.
   */
  private parseStyle(s: Record<string, any>): CellStyle | undefined {
    const style: CellStyle = {};

    // ── Font: nested (font.bold) or flat (bold directly on s) ──
    // s.font ?? s ensures we always have a record (s itself is non-null)
    const font = (s.font as Record<string, any>) || s;
    if (font.bold) style.bold = true;
    if (font.italic) style.italic = true;
    if (font.underline) style.underline = true;
    if (font.color && typeof font.color === 'object' && 'rgb' in font.color) {
      const hex = (font.color as { rgb: string }).rgb;
      style.color = hex.startsWith('#') ? hex : '#' + hex;
    }
    if (typeof font.sz === 'number') style.fontSize = font.sz;
    if (font.name) style.fontName = font.name;

    // ── Fill: nested (fill.fgColor.rgb) or flat (fgColor.rgb directly) ──
    const fillFg = ((s.fill as Record<string, any>)?.fgColor || s.fgColor) as { rgb?: string } | undefined;
    if (fillFg?.rgb) {
      // SheetJS returns raw hex without '#' (e.g. "33CCCC").
      // x-spreadsheet (Canvas 2D) requires CSS colors with '#'.
      const hex = fillFg.rgb;
      style.bgColor = hex.startsWith('#') ? hex : '#' + hex;
    }

    // ── Alignment: XLSX nested only (BIFF8 flattens horizontal/vertical) ──
    const align = (s.alignment || s) as Record<string, any>;
    if (align.horizontal) style.align = align.horizontal as CellStyle['align'];
    if (align.vertical) style.valign = align.vertical as CellStyle['valign'];
    if (align.wrapText || align.wrap) style.textWrap = true;

    // ── Border: XLSX nested only (BIFF8 may store edge names flat) ──
    const borderObj: Record<string, any> = {};
    const nestedBorder = s.border as Record<string, any> | undefined;
    for (const side of XlsBridge.STYLE_SIDES) {
      // Nested: s.border.top = {style: 'thin', color: {rgb: 'FF0000'}}
      const nb = nestedBorder?.[side];
      if (nb?.style) {
        borderObj[side] = { style: nb.style as BorderStyle['style'], color: nb.color?.rgb || '#000000' };
        continue;
      }
      // Flat BIFF8: s may have edge names like s.topStyle, s.topColor
      // (SheetJS CE doesn't export flat borders; only XLSX does)
    }
    if (Object.keys(borderObj).length > 0) style.border = borderObj;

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

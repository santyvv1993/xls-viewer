# XLS Viewer

View and edit **.xls** and **.xlsx** files directly in VS Code — with full spreadsheet editing, formatting, and export to JSON/CSV.

![XLS Viewer icon](media/icon.svg)

## Features

- **📊 Open .xls and .xlsx files** — double-click any spreadsheet in VS Code's file explorer
- **✏️ Edit cells inline** — double-click a cell, type, press Enter
- **🎨 Format cells** — bold, italic, colors, borders, merge, alignment (via toolbar)
- **📑 Multiple sheets** — tabs at the bottom to switch between sheets
- **💾 Save changes** — Ctrl+S saves back to the original file
- **📄 Export to JSON / CSV** — toolbar buttons export the current data
- **🌙 Dark/Light theme** — follows your VS Code theme automatically
- **⚡ Fast** — canvas-based rendering, virtual scrolling for large files

## Why XLS Viewer?

Most VS Code extensions for Excel either:

- Only support **.xlsx** modern format (not legacy **.xls** binary)
- Are **all-in-one suites** (Word, PDF, PowerPoint) — heavy and unfocused
- Are **abandoned** or require **expensive licenses**

XLS Viewer focuses on **just spreadsheets**, with first-class support for the legacy **.xls** format still common in enterprise and banking systems.

## Usage

1. Install the extension
2. Open any `.xls` or `.xlsx` file in VS Code
3. The spreadsheet opens in a visual editor tab
4. Edit cells, apply formatting, switch sheets
5. Press `Ctrl+S` to save, or use Export buttons for JSON/CSV

## Supported Formats

| Format | Read | Write | Notes |
|--------|:----:|:-----:|-------|
| .xlsx | ✅ | ✅ | Full support |
| .xls (Excel 97-2004) | ✅ | ✅ | Values preserved; formatting may be simplified |
| .csv | 🔜 | — | Planned for future release |

## Requirements

- VS Code 1.80.0 or higher

## Extension Settings

This extension contributes no settings (yet).

## Known Issues

- **.xls save formatting**: When saving to .xls (binary format), complex formatting (merged cells, colors, borders) may be simplified. For full formatting preservation, save as .xlsx.
- **Formulas**: SheetJS parses formulas as text strings (e.g., `=SUM(A1:A10)`). Formula calculation is not supported.
- **File size**: Very large files (>20MB) may take a few seconds to load.

## Release Notes

See [CHANGELOG.md](CHANGELOG.md).

## License

MIT

## Support

Report issues at: [github.com/santyvv1993/xls-viewer/issues](https://github.com/santyvv1993/xls-viewer/issues)

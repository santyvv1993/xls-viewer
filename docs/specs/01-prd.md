# PRD: xls-viewer — VS Code Extension for .xls/.xlsx

> Version: 1.0 | Status: Draft | Author: Santiago Valencia | Date: 2026-07-30
> Scope: docs/specs/00-scope.md

## Executive Summary

xls-viewer es una extensión de VS Code liviana y enfocada para visualizar y editar archivos Excel, con énfasis en el formato **.xls binario legacy** (Excel 97-2004) que domina en sistemas empresariales y bancarios. A diferencia de las extensiones existentes — que son navajas suizas pesadas, están abandonadas, ignoran .xls, o requieren licencias enterprise — xls-viewer ofrece un editor visual tipo hoja de cálculo con edición inline completa, soporte para múltiples hojas, y exportación a formatos dev-friendly (JSON, CSV). Está construida sobre SheetJS (parser/writer) y x-spreadsheet (grid canvas), pesa menos y no arrastra dependencias de Word/PDF/PPT.

## User Personas

### Persona 1: Developer con datos legacy
- **Rol:** Desarrollador backend / AS400
- **Goal:** Abrir reportes .xls generados por sistemas mainframe, ojear datos, corregir valores, y exportar a JSON para procesar con scripts
- **Pain point:** Tiene que abrir Excel (lento, pesado) o usar Office Viewer que trae mil features que no necesita. Nadie cubre bien .xls binario

### Persona 2: Data analyst en VS Code
- **Rol:** Analista / data scientist
- **Goal:** Explorar archivos .xlsx directamente en el IDE sin cambiar de ventana, hacer ediciones rápidas, y exportar a CSV para pipelines de datos
- **Pain point:** Las extensions actuales o no editan, o son muy básicas (solo tabla de solo lectura)

### Persona 3: Dev que recibe excels de clientes
- **Rol:** Freelancer / consultor
- **Goal:** Abrir archivos .xls/.xlsx que le mandan, extraer datos a JSON/CSV para meterlos en su código
- **Pain point:** No quiere instalar una suite office entera ni pagar licencias solo para ver un archivo

## Functional Requirements (EARS Notation)

### FR-1: Apertura de archivos
**Ubiquitous:** The extension **shall** register as the default editor for `.xls` and `.xlsx` files in VS Code.

### FR-2: Carga de workbook
**Event-driven:** WHEN the user opens an `.xls` or `.xlsx` file THE extension SHALL parse the file with SheetJS and render the workbook in a custom WebView editor.

### FR-3: Navegación entre hojas
**Ubiquitous:** The WebView **shall** display a tab bar with all sheet names from the workbook. WHEN the user clicks a sheet tab THE grid SHALL switch to display that sheet's contents.

### FR-4: Visualización de celdas
**Ubiquitous:** The grid **shall** render cell values (text, numbers, dates) as they appear in the original file, respecting basic formatting (font, color, alignment) where x-spreadsheet supports it.

### FR-5: Edición inline de valores
**Event-driven:** WHEN the user double-clicks a cell THEN the cell SHALL enter edit mode. WHEN the user types a new value and presses Enter/Tab THEN the cell SHALL update AND the workbook data SHALL be marked as dirty (unsaved changes).

### FR-6: Soporte de edición full
**Ubiquitous:** The grid **shall** support: insert row, delete row, insert column, delete column, merge cells, font bold/italic/underline, text color, fill color, borders, text alignment, and text wrapping — as provided by x-spreadsheet.

### FR-7: Guardado de archivo
**Event-driven:** WHEN the user presses Ctrl+S (or Cmd+S) AND the workbook has unsaved changes THEN the extension SHALL serialize the workbook data with SheetJS and write it back to the original file path.

### FR-8: Exportar a JSON
**Event-driven:** WHEN the user clicks "Export → JSON" in the toolbar THEN the extension SHALL generate a JSON representation of the active sheet (or all sheets) and save it to a user-chosen location.

### FR-9: Exportar a CSV
**Event-driven:** WHEN the user clicks "Export → CSV" in the toolbar THEN the extension SHALL generate a CSV file of the active sheet and save it to a user-chosen location.

### FR-10: Soporte .xls binario
**Ubiquitous:** The extension **shall** read files of type BIFF8 (.xls, Excel 97-2004) using SheetJS. **Optional:** WHERE the file is BIFF8 AND the user saves changes, THE extension SHALL write back to BIFF8 format (with documented formatting limitations).

### FR-11: Tema oscuro/claro
**Ubiquitous:** The WebView **shall** detect the VS Code theme (dark/light) and apply matching styles to the spreadsheet grid and surrounding UI.

### FR-12: Feedback de estado
**State-driven:** WHILE SheetJS is parsing a file (especially large .xls files) THE extension SHALL show a loading indicator in the WebView.

### FR-13: Manejo de archivos grandes
**State-driven:** WHILE a workbook has more than 10,000 cells THE extension SHALL render using x-spreadsheet's virtual scrolling (only visible rows are DOM elements).

### FR-14: Archivos inválidos
**Unwanted:** IF SheetJS fails to parse the file (corrupt, unsupported format, encryption not supported) THEN the extension SHALL display a clear error message in the WebView AND NOT crash VS Code.

### FR-15: Archivos .xls con formato complejo
**Unwanted:** IF the file is .xls with complex formatting (merged cells, conditional formatting, charts) AND the user saves changes THEN the extension SHALL preserve cell VALUES and basic formatting, but complex formatting MAY be simplified — the user SHALL be warned on first save of an .xls file.

## Non-Functional Requirements

### Performance
- NFR-1: Archivos .xls de hasta 10MB deben abrirse en menos de 3 segundos
- NFR-2: Archivos .xlsx de hasta 20MB deben abrirse en menos de 2 segundos
- NFR-3: La edición de celdas no debe tener latencia perceptible (<100ms entre tipeo y display)
- NFR-4: El WebView no debe bloquear el hilo principal de VS Code

### Security
- NFR-5: La extensión opera 100% local — no envía datos a ningún servidor externo
- NFR-6: SheetJS se instala desde el CDN oficial y se verifica el checksum (vendoring)

### Compatibility
- NFR-7: Compatible con VS Code >= 1.80.0
- NFR-8: Compatible con VS Code for the Web (vscode.dev) — no depende de Node APIs que no existan en web
- NFR-9: Funciona en Windows, macOS, Linux

### Reliability
- NFR-10: Guardado atómico: escribir a archivo temporal primero, luego renombrar
- NFR-11: Autoguardado no — solo guardado explícito (Ctrl+S)

### Maintainability
- NFR-12: SheetJS versionado vía vendoring (tarball en repo), no vía npm
- NFR-13: x-spreadsheet integrado como dependencia npm normal (`x-data-spreadsheet`)

## Edge Cases & Error States

| Scenario | Expected behavior |
|---|---|
| Archivo .xls protegido con contraseña (XOR) | SheetJS CE soporta XOR — mostrar advertencia "encriptación XOR detectada, puede no abrirse correctamente" |
| Archivo .xls protegido con contraseña (no XOR) | SheetJS CE NO lo soporta — mostrar error claro "Este archivo usa un método de encriptación no soportado" |
| Archivo vacío (0 bytes) | Mostrar mensaje "El archivo está vacío o corrupto" |
| Archivo con una sola celda | Renderizar normalmente (no hay mínimo de filas/columnas) |
| Archivo con 100 hojas | Mostrar tabs con scrolling horizontal si es necesario |
| Archivo abierto por otro programa (bloqueado) | VS Code CustomEditor API maneja el file locking — mostrar "El archivo está siendo usado por otro programa" si falla escritura |
| Usuario edita y cierra sin guardar | VS Code CustomEditor API maneja el "unsaved changes" dialog automáticamente |
| Fecha en formato serial de Excel | SheetJS devuelve el número serial — mostrar como fecha formateada cuando el formato de celda lo indique |
| .xls con >65,536 filas | No debería existir (limitación del formato). Si ocurre, SheetJS trunca — mostrar advertencia |

## Dependencies

| Dependency | Why | Status |
|-----------|-----|--------|
| SheetJS `xlsx` v0.20.3 | Parser/writer para .xls y .xlsx | Available (CDN) |
| `x-data-spreadsheet` | Grid UI canvas-based | Available (npm) |
| VS Code API (`vscode.CustomEditorProvider`) | Custom editor integration | Available (built-in) |
| Node.js `fs` module | File read/write | Available (extension host) |

## Assumptions
- x-spreadsheet puede integrarse dentro de un WebView de VS Code sin conflictos de CSP
- x-spreadsheet recibe datos en un formato compatible con la salida de SheetJS (arreglo de arreglos)
- La serialización workbook → grid → workbook es bidireccional sin pérdida de datos (valores)
- SheetJS puede escribir .xls binario (BIFF8) a partir del modelo de datos interno — aún con limitaciones de formato

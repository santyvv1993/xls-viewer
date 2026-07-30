# Scope: xls-viewer — VS Code Extension

> Status: approved
> Created: 2026-07-30

## Problem
No existe una extensión de VS Code **ligera y enfocada** para ver y editar archivos Excel, especialmente el formato **.xls binario legacy** (Excel 97-2004) que sigue siendo común en sistemas empresariales y bancarios.

Las opciones existentes:
- **Office Viewer** (cweijan) — navaja suiza pesada, hace Word/PDF/PPT, Excel es secundario
- **Spreadsheet Viewer** (GrapeCity) — abandonado, solo .xlsx
- **XLSX Editor** (Muhammad Ahmad) — solo .xlsx moderno
- **Document Viewer** (Syncfusion) — enterprise, requiere licencia comercial

## Success Criteria
1. Abrir archivos .xls (binario BIFF8/BIFF5) y .xlsx con un editor visual dentro de VS Code
2. Navegar entre hojas del libro
3. Edición inline de celdas: cambiar valores, texto, números
4. Insertar y eliminar filas/columnas
5. Merge cells, colores, fonts — lo que el motor de grid soporte
6. Guardar cambios al archivo original (.xls o .xlsx)
7. Exportar a JSON y CSV
8. UI consistente con el theme de VS Code (dark/light)
9. Liviano: solo Excel, no arrastra otros formatos

## Out of Scope (Fase 1)
- Ejecución de fórmulas (SheetJS no calcula, solo parsea)
- Preservación al 100% de formatos complejos al guardar .xls (merged cells, colores, borders pueden simplificarse)
- Edición de macros (VBA), gráficos, tablas dinámicas
- Control de versiones / diff de spreadsheets
- Soporte CSV (fase posterior)
- Soporte ODS, XLSB, u otros formatos

## Tech Stack
| Layer | Technology | Rationale |
|-------|-----------|-----------|
| Language | TypeScript | VS Code extension standard |
| Parser/Writer | SheetJS v0.20.3 (CDN install) | Only library that reads AND writes .xls binary |
| Grid UI | `x-data-spreadsheet` (x-spreadsheet) | Mature, MIT, canvas-based, feature-rich |
| Editor API | CustomEditorProvider + WebView | VS Code standard for visual editors |
| Build | esbuild | Fast bundling for WebView + extension |

## Constraints
- SheetJS debe instalarse desde CDN oficial (npm tiene versión desactualizada con vulnerabilidades)
- x-spreadsheet renderiza en canvas — no usa DOM, es rápido incluso con miles de celdas
- El WebView se comunica con el host via `postMessage` (serialización JSON)
- .xls binario max 65,536 filas × 256 columnas (BIFF8)
- Al guardar .xls, SheetJS no preserva 100% del formato visual — pérdida aceptable para Fase 1

## Risks
| Risk | Probability | Impact | Mitigation |
|------|-------------|--------|------------|
| x-spreadsheet desactualizado (fork necesario) | Media | Alto | Evaluar Wolf Table como alternativa; si falla, fork propio |
| SheetJS CDN cambia URL | Baja | Medio | Vendorizar el tarball en el repo |
| Edición .xls → guardado con pérdida de formato | Alta | Bajo | Documentar limitación; priorizar .xlsx para guardado completo |

# Task Breakdown: xls-viewer

> Total tasks: 20 | Estimated time: ~26h | Status: Draft
> Derived from: docs/specs/04-plan.md

## Legend
- **ID:** Sequential task ID
- **Phase:** 1=Scaffold, 2=Viewer, 3=Editor, 4=Ship
- **Priority:** P0 (blocking) / P1 (important) / P2 (nice)
- **Est:** Hours (0.5 = tiny, 1-4 = normal)

## Phase 1 — Scaffold (4.5h)

### T-001: Inicializar proyecto VS Code Extension
- **Phase:** 1 | **Priority:** P0 | **Est:** 1h
- **Objective:** Crear estructura del proyecto con package.json, tsconfig, esbuild config, y scripts
- **Inputs:** docs/specs/02-architecture.md (file structure section)
- **Outputs:** `package.json`, `tsconfig.json`, `build.js`, `.vscodeignore`, `eslint.config.js`
- **Acceptance check:** `npm run build` compila sin errores y produce `out/extension.js`
- **Depends on:** none

### T-002: Vendorizar SheetJS
- **Phase:** 1 | **Priority:** P0 | **Est:** 0.5h
- **Objective:** Descargar SheetJS v0.20.3 desde CDN oficial y configurar como dependencia local
- **Inputs:** docs/specs/02-architecture.md — ADR-2
- **Outputs:** `vendor/xlsx-0.20.3.tgz`, `package.json` actualizado
- **Acceptance check:** `npm install` resuelve `import * as XLSX from 'xlsx'` sin errores, `XLSX.version === '0.20.3'`
- **Depends on:** T-001

### T-003: Implementar extension.ts y XlsEditorProvider
- **Phase:** 1 | **Priority:** P0 | **Est:** 2h
- **Objective:** Registrar la extensión, implementar CustomEditorProvider que abre WebView al hacer clic en .xls/.xlsx
- **Inputs:** VS Code CustomEditor API docs, docs/specs/02-architecture.md
- **Outputs:** `src/extension.ts`, `src/editor.ts`, `src/document.ts`, `src/protocol.ts`
- **Acceptance check:** Al hacer clic en un .xls en VS Code → se abre un WebView en blanco (sin crash)
- **Depends on:** T-001

### T-004: Implementar xls-bridge.ts (lectura)
- **Phase:** 1 | **Priority:** P0 | **Est:** 1.5h
- **Objective:** Implementar `readWorkbook()` que usa SheetJS para parsear .xls/.xlsx y devuelve WorkbookData
- **Inputs:** SheetJS docs, docs/specs/02-architecture.md (Data Model section)
- **Outputs:** `src/xls-bridge.ts`
- **Acceptance check:** `readWorkbook('test.xls')` devuelve un objeto con sheets[], cada sheet con rows[][] con valores correctos
- **Depends on:** T-002

### T-005: WebView shell + pipeline end-to-end básico
- **Phase:** 1 | **Priority:** P0 | **Est:** 2h
- **Objective:** Crear WebView HTML con postMessage listener. Pipeline: abrir .xls → SheetJS parsea → postMessage → WebView muestra datos en tabla HTML simple
- **Inputs:** docs/specs/02-architecture.md (Communication Protocol)
- **Outputs:** `src/webview/app.ts`, `media/styles.css`, `src/webview/messaging.ts`
- **Acceptance check:** Abrir .xls → se ven los valores de las celdas en una tabla HTML dentro del WebView
- **Depends on:** T-003, T-004

---

## Phase 2 — Viewer (7h)

### T-006: Integrar x-spreadsheet en WebView
- **Phase:** 2 | **Priority:** P0 | **Est:** 2h
- **Objective:** Instalar x-data-spreadsheet, crear wrapper, configurar esbuild para bundlear x-spreadsheet, inicializar grid en el WebView
- **Inputs:** x-spreadsheet npm docs
- **Outputs:** `src/webview/spreadsheet-grid.ts` (wrapper), actualizar `build.js` para bundle del WebView
- **Acceptance check:** WebView muestra un grid canvas vacío de x-spreadsheet (sin datos)
- **Depends on:** T-005

### T-007: Mapear WorkbookData → x-spreadsheet
- **Phase:** 2 | **Priority:** P0 | **Est:** 1.5h
- **Objective:** Convertir el WorkbookData de SheetJS al formato interno de x-spreadsheet (cell data + styles) y cargarlo en el grid
- **Inputs:** x-spreadsheet cell API docs
- **Outputs:** actualizar `src/webview/spreadsheet-grid.ts`
- **Acceptance check:** Abrir .xls → grid muestra celdas con valores correctos. Abrir .xlsx con formato → grid muestra colores/fonts
- **Depends on:** T-006, T-004

### T-008: Implementar sheet tabs
- **Phase:** 2 | **Priority:** P0 | **Est:** 1h
- **Objective:** Crear tabs de hojas debajo del toolbar, cambiar sheet activo en x-spreadsheet al hacer clic
- **Inputs:** docs/specs/03-user-stories.md — US-2
- **Outputs:** `src/webview/sheet-tabs.ts`
- **Acceptance check:** Workbooks con múltiples hojas muestran tabs clickeables. Al cambiar de hoja, el grid se actualiza
- **Depends on:** T-007

### T-009: Toolbar básico
- **Phase:** 2 | **Priority:** P1 | **Est:** 1h
- **Objective:** Crear toolbar con botones Save, Export (dropdown JSON/CSV), y dirty indicator
- **Inputs:** docs/specs/02-architecture.md (Component Tree)
- **Outputs:** `src/webview/toolbar.ts`, update `media/styles.css`
- **Acceptance check:** Toolbar visible con botones. Dirty indicator (punto/símbolo) aparece cuando hay cambios sin guardar
- **Depends on:** T-007

### T-010: Sincronizar dirty state
- **Phase:** 2 | **Priority:** P0 | **Est:** 1h
- **Objective:** Propagar dirty state desde WebView hacia VS Code para que el "unsaved changes" dialog funcione correctamente
- **Inputs:** VS Code WebView `onDidChangeDirty` API
- **Outputs:** actualizar `src/editor.ts`, `src/webview/messaging.ts`
- **Acceptance check:** Editar celda → VS Code muestra indicador de archivo sin guardar. Cerrar WebView con cambios → VS Code pregunta "¿Guardar cambios?"
- **Depends on:** T-009

---

## Phase 3 — Editor (10h)

### T-011: Implementar guardado (Save pipeline)
- **Phase:** 3 | **Priority:** P0 | **Est:** 2h
- **Objective:** Pipeline completo: WebView extrae datos de x-spreadsheet → postMessage → xls-bridge.writeWorkbook() → fs.writeFile
- **Inputs:** docs/specs/03-user-stories.md — US-5, x-spreadsheet `getData()` API
- **Outputs:** actualizar `src/xls-bridge.ts`, `src/webview/spreadsheet-grid.ts`, actualizar `src/editor.ts`
- **Acceptance check:** Editar celda → Ctrl+S → reabrir archivo → cambio persistido
- **Depends on:** T-010

### T-012: Guardado atómico
- **Phase:** 3 | **Priority:** P1 | **Est:** 0.5h
- **Objective:** Implementar write-to-temp + rename pattern para evitar corrupción
- **Inputs:** docs/specs/02-architecture.md — ADR-6
- **Outputs:** actualizar `src/xls-bridge.ts`
- **Acceptance check:** Forzar error de escritura (permisos) → archivo original intacto. Guardado normal → archivo correcto
- **Depends on:** T-011

### T-013: Toolbar de formato
- **Phase:** 3 | **Priority:** P0 | **Est:** 2h
- **Objective:** Agregar botones de formato a la toolbar: bold, italic, underline, text color, fill color, borders, merge, alignment, text wrap
- **Inputs:** docs/specs/03-user-stories.md — US-6, x-spreadsheet style API
- **Outputs:** actualizar `src/webview/toolbar.ts`, `media/styles.css`
- **Acceptance check:** Seleccionar celdas → aplicar bold/color/merge → se refleja en el grid visualmente
- **Depends on:** T-009

### T-014: Serializar formato al guardar
- **Phase:** 3 | **Priority:** P1 | **Est:** 2h
- **Objective:** Al guardar, extraer estilo de cada celda desde x-spreadsheet y pasarlo a SheetJS (para .xlsx preserva formato, para .xls preserva valores)
- **Inputs:** SheetJS `cell.s` style format, x-spreadsheet `getCellStyle()` API
- **Outputs:** actualizar `src/xls-bridge.ts`, `src/webview/spreadsheet-grid.ts`
- **Acceptance check:** Aplicar bold rojo a una celda → guardar → reabrir → el bold rojo persiste (en .xlsx). En .xls el valor se guarda correctamente
- **Depends on:** T-011, T-013

### T-015: Insertar/eliminar filas y columnas
- **Phase:** 3 | **Priority:** P1 | **Est:** 1h
- **Objective:** Menú contextual en cabeceras de fila/columna para insertar y eliminar
- **Inputs:** docs/specs/03-user-stories.md — US-7, x-spreadsheet `insertRow()`/`deleteCol()` API
- **Outputs:** actualizar `src/webview/spreadsheet-grid.ts`
- **Acceptance check:** Right-click row header → "Insert row above" → fila nueva aparece. Delete row → fila desaparece. Dirty state se activa
- **Depends on:** T-007

### T-016: Exportar a JSON
- **Phase:** 3 | **Priority:** P1 | **Est:** 1h
- **Objective:** Exportar hoja activa (o todas) a archivo JSON con estructura `{sheetName: [{A1: val, ...}]}`
- **Inputs:** docs/specs/03-user-stories.md — US-8
- **Outputs:** actualizar `src/xls-bridge.ts`, `src/editor.ts`
- **Acceptance check:** Click "Export → JSON" → diálogo de guardado → archivo JSON válido
- **Depends on:** T-011

### T-017: Exportar a CSV
- **Phase:** 3 | **Priority:** P1 | **Est:** 1h
- **Objective:** Exportar hoja activa a CSV (UTF-8, coma delimiter, header opcional)
- **Inputs:** docs/specs/03-user-stories.md — US-9
- **Outputs:** actualizar `src/xls-bridge.ts`, `src/editor.ts`
- **Acceptance check:** Click "Export → CSV" → diálogo → archivo CSV válido importable en Excel/Google Sheets
- **Depends on:** T-011

---

## Phase 4 — Ship (5h)

### T-018: Manejo de errores
- **Phase:** 4 | **Priority:** P2 | **Est:** 1.5h
- **Objective:** Mostrar mensajes claros para archivos corruptos, encriptados, vacíos, o no soportados
- **Inputs:** docs/specs/03-user-stories.md — US-11, docs/specs/01-prd.md (Edge Cases table)
- **Outputs:** actualizar `src/webview/app.ts`, `src/xls-bridge.ts`
- **Acceptance check:** Abrir archivo corrupto → mensaje "No se pudo abrir: [razón]". Abrir .txt → extensión no se activa
- **Depends on:** T-005

### T-019: Theme sync + loading indicator
- **Phase:** 4 | **Priority:** P2 | **Est:** 1.5h
- **Objective:** Sincronizar dark/light theme de VS Code con WebView. Mostrar spinner al cargar archivos grandes
- **Inputs:** docs/specs/03-user-stories.md — US-10, US-12, VS Code `activeColorTheme` API
- **Outputs:** actualizar `src/webview/app.ts`, `media/styles.css`
- **Acceptance check:** Cambiar theme en VS Code → WebView se actualiza en <1s. Abrir .xls de 5MB → spinner visible mientras parsea
- **Depends on:** T-009

### T-020: README, CHANGELOG, icono, packaging
- **Phase:** 4 | **Priority:** P0 | **Est:** 1h
- **Objective:** Escribir README con screenshots, CHANGELOG, icono 128x128, verificar metadata en package.json
- **Inputs:** docs/specs/01-prd.md, docs/specs/03-user-stories.md
- **Outputs:** `README.md`, `CHANGELOG.md`, `media/icon.png`
- **Acceptance check:** `vsce package` produce .vsix válido. `vsce ls` muestra todos los archivos esperados
- **Depends on:** Phase 3 completo

### T-021: Integrity audit
- **Phase:** 4 | **Priority:** P0 | **Est:** 1h
- **Objective:** Verificar que todos los módulos están conectados, cada función tiene un caller, no hay código huérfano
- **Inputs:** Todos los archivos del proyecto
- **Outputs:** Reporte de audit (puede ser inline en commit message)
- **Acceptance check:** Cada clase/función pública tiene al menos un caller. El flujo activate → open → render → edit → save → export está completo
- **Depends on:** T-020

### T-022: Publicar a VS Code Marketplace + OpenVSX
- **Phase:** 4 | **Priority:** P0 | **Est:** 1h
- **Objective:** Configurar GitHub Actions publish workflow, generar PATs, publicar extensión
- **Inputs:** vscode-extension-publish skill, docs/specs/02-architecture.md
- **Outputs:** `.github/workflows/publish.yml`, secrets configurados en GitHub
- **Acceptance check:** Workflow corre exitosamente. Extensión aparece en marketplace.visualstudio.com y open-vsx.org
- **Depends on:** T-021

## Task Graph

```
Phase 1                    Phase 2                  Phase 3                      Phase 4
T-001 (init) ──┐       T-006 (x-spreadsheet)     T-011 (save pipeline) ◄──┐   T-018 (errors)
               │             │                          │                  │   T-019 (theme)
T-002 (SheetJS)│       T-007 (map data) ◄── T-004      │                  │   T-020 (readme)
               │             │                          ├── T-012 (atomic)─┤   T-021 (audit)
T-003 (editor)─┤       T-008 (sheet tabs)              ├── T-013 (format) │   T-022 (publish)
               │             │                          ├── T-014 (serial)─┘
T-004 (bridge)─┤       T-009 (toolbar)                 ├── T-015 (ins/del)
               │             │                          ├── T-016 (json)
T-005 (webview)┘       T-010 (dirty state)             └── T-017 (csv)
```

## Summary

| Phase | Tasks | Hours | P0 | P1 | P2 |
|-------|-------|-------|----|----|----|
| 1 — Scaffold | 5 | 7h | 5 | 0 | 0 |
| 2 — Viewer | 5 | 6.5h | 4 | 1 | 0 |
| 3 — Editor | 7 | 9.5h | 2 | 5 | 0 |
| 4 — Ship | 5 | 6h | 3 | 0 | 2 |
| **Total** | **22** | **29h** | **14** | **6** | **2** |

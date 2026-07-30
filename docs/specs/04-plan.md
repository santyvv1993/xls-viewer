# Implementation Plan: xls-viewer

> Derived from: docs/specs/01-prd.md, docs/specs/02-architecture.md, docs/specs/03-user-stories.md
> Status: Draft | Date: 2026-07-30

## Milestones

```
Phase 1 ──► Phase 2 ──► Phase 3 ──► Phase 4
(Scaffold)   (Viewer)     (Editor)     (Ship)
```

## Phase 1: Scaffold — project skeleton + SheetJS + WebView shell

**Goal:** Tener el proyecto de extensión compilando, con SheetJS integrado, un WebView que se abre al hacer click en un .xls, y el pipeline de datos funcionando.

| # | Task | Files | Deps | Est. |
|---|------|-------|------|------|
| 1.1 | Inicializar proyecto VS Code Extension (package.json, tsconfig, build) | `package.json`, `tsconfig.json`, `build.js`, `.vscodeignore` | none | 1h |
| 1.2 | Vendorizar SheetJS (descargar tarball + instalar) | `vendor/xlsx-0.20.3.tgz` | 1.1 | 0.5h |
| 1.3 | Implementar `extension.ts` + `XlsEditorProvider` básico | `src/extension.ts`, `src/editor.ts`, `src/document.ts` | 1.1 | 2h |
| 1.4 | Implementar `xls-bridge.ts` con SheetJS (readWorkbook) | `src/xls-bridge.ts` | 1.2 | 1.5h |
| 1.5 | Crear WebView shell (HTML + postMessage listener) | `src/webview/app.ts`, `media/styles.css` | 1.3 | 1.5h |
| 1.6 | Pipeline end-to-end: abrir .xls → WebView muestra datos en tabla HTML simple | — | 1.4, 1.5 | 1h |

**Milestone check:** Abrir un .xls en VS Code → se abre el WebView → se ven los valores de las celdas en una tabla

**Risk:** x-spreadsheet puede tener problemas de integración con WebView CSP → **Mitigation:** Fase 1 usa tabla HTML básica para validar el pipeline. x-spreadsheet se integra en Fase 2.

---

## Phase 2: Viewer — x-spreadsheet grid + sheet tabs + navegación

**Goal:** Reemplazar la tabla HTML por x-spreadsheet con grid visual completo, tabs de hojas, y navegación.

| # | Task | Files | Deps | Est. |
|---|------|-------|------|------|
| 2.1 | Integrar x-spreadsheet en el WebView (instalar + wrapper) | `src/webview/spreadsheet-grid.ts`, actualizar `build.js` | 1.5 | 2h |
| 2.2 | Mapear WorkbookData → x-spreadsheet format (carga de datos) | `src/webview/spreadsheet-grid.ts` | 2.1, 1.6 | 1.5h |
| 2.3 | Implementar sheet tabs con cambio de hoja | `src/webview/sheet-tabs.ts` | 2.2 | 1h |
| 2.4 | Toolbar básico (Save + Export buttons) | `src/webview/toolbar.ts` | 2.2 | 1h |
| 2.5 | Sincronizar dirty state entre WebView y VS Code | `src/editor.ts`, `src/webview/messaging.ts` | 2.3 | 1h |

**Milestone check:** Abrir .xls → grid visual con x-spreadsheet → se ven colores/fonts → se puede cambiar de hoja → dirty indicator funciona

---

## Phase 3: Editor — edición inline + guardado + formato

**Goal:** Editar celdas, aplicar formato (merge, colores, borders), guardar cambios al archivo original.

| # | Task | Files | Deps | Est. |
|---|------|-------|------|------|
| 3.1 | Implementar save pipeline: WebView → postMessage → SheetJS write → fs | `src/xls-bridge.ts`, `src/editor.ts` | 2.4 | 2h |
| 3.2 | Guardado atómico (temp file + rename) | `src/xls-bridge.ts` | 3.1 | 0.5h |
| 3.3 | Toolbar de formato (negrita, color, merge, borders, align) | `src/webview/toolbar.ts` | 2.4 | 2h |
| 3.4 | Serializar formato x-spreadsheet → SheetJS al guardar | `src/xls-bridge.ts` | 3.1, 3.3 | 2h |
| 3.5 | Insertar/eliminar filas y columnas (context menu) | `src/webview/spreadsheet-grid.ts` | 2.2 | 1h |
| 3.6 | Exportar a JSON | `src/xls-bridge.ts`, `src/editor.ts` | 3.1 | 1h |
| 3.7 | Exportar a CSV | `src/xls-bridge.ts`, `src/editor.ts` | 3.1 | 1h |

**Milestone check:** Editar celda → guardar → reabrir archivo → cambio persistido. Merge/font/color se guardan en .xlsx. Export a JSON y CSV funciona.

---

## Phase 4: Ship — polish, errores, packaging, publish

**Goal:** Extensión pulida, con manejo de errores, theme sync, y publicada en Marketplace.

| # | Task | Files | Deps | Est. |
|---|------|-------|------|------|
| 4.1 | Manejo de errores (archivos inválidos, encriptados, vacíos) | `src/xls-bridge.ts`, `src/webview/app.ts` | 3.1 | 1.5h |
| 4.2 | Sincronización de tema (dark/light) | `src/webview/app.ts`, `media/styles.css` | 2.4 | 1h |
| 4.3 | Loading indicator para archivos grandes | `src/webview/app.ts` | 2.4 | 0.5h |
| 4.4 | Integrity audit (verificar que todos los módulos están conectados) | — | Phase 3 | 1h |
| 4.5 | README, CHANGELOG, icono, metadata | `README.md`, `CHANGELOG.md` | — | 1h |
| 4.6 | Build + package + publish a Marketplace (y OpenVSX) | `.github/workflows/publish.yml`, `vsce package` | 4.5 | 1h |

**Milestone check:** Extensión publicada en VS Code Marketplace. Se puede instalar con `code --install-extension`.

## Testing Strategy

| Type | Scope | Tool |
|------|-------|------|
| Unit tests | `xls-bridge.ts`: parse, write, export | Vitest (rápido, compatible esbuild) |
| Integration | Pipeline extension host → WebView | VS Code Extension Testing API |
| Manual QA | x-spreadsheet rendering, formato visual, archivos .xls reales | Prueba con corpus de archivos .xls/.xlsx |
| Edge cases | Archivos corruptos, vacíos, encriptados, >65K filas | Tests unitarios + manual |

## Rollback Plan

1. Si la extensión publicada tiene un bug crítico, despublicar temporalmente desde Marketplace
2. Fix en branch, merge a main, tag, re-publish
3. Los usuarios existentes reciben actualización automática (VS Code actualiza extensions automáticamente)

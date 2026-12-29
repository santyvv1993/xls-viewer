# Change Log

All notable changes to this project will be documented in this file.

## [0.2.1] - 2026-12-29

### Changed
- Dependencias de desarrollo al día: `@vscode/vsce` 3.9.2 → 4.1.1, `esbuild` 0.24.2 → 0.28.2
  (`npm audit` sobre el árbol declarado baja de 7 avisos —2 críticos— a 3 moderados, todos de
  herramientas de empaquetado).
- Workflow de publicación: `actions/checkout@v7`, `actions/setup-node@v7`, Node 24 y nuevo input
  `auth` (`oidc` por defecto / `pat` de emergencia) con `vsce publish --oidc`, porque los PAT
  globales de Azure DevOps se retiraron el 2026-12-01.
- Hoja de ruta en `docs/PUBLISHING.md`: preparación única, datos que se llenan en el workflow y
  verificación en ambos registros.

### Removed
- La dependencia npm `x-data-spreadsheet` en `dependencies`: **no se importaba en ningún lado**
  (el webview usa la copia global vendida en `media/xspreadsheet.js`). Era la única crítica del
  `npm audit` (`x-data-spreadsheet` ≤ 1.1.9, XSS) y no tenía versión parcheada.
  La copia de `media/xspreadsheet.js` sigue igual: se usa en `mode: 'read'` y el webview carga con
  CSP estricta (`default-src 'none'`, `script-src 'nonce-…'`).

### Changed (paquete)
- El VSIX ya no lleva `vendor/xlsx-0.20.3.tgz` (2,3 MB): esbuild incrusta SheetJS en
  `out/extension.js`, así que el tarball sólo hacía falta para instalar y compilar. El paquete
  pasa de 2,56 MB a **278 KB** (`.vscodeignore`: `vendor/**`, `test-sample.xlsx`).

### Verificado
- `npm run verify` (`tsc --noEmit` + build esbuild de extensión y webview) ✅
- `npx @vscode/vsce package` con vsce 4.1.1 → VSIX 0.2.1, metadata confirmada dentro del paquete.

## [0.2.0] - 2026-08-01

### Changed — Pivote a visor de solo lectura
- **El proyecto ahora es SOLO un visor de .xls legacy** — no .xlsx, no edición
- Usa `CustomReadonlyEditorProvider`: el archivo original **nunca se modifica**
- Eliminado todo el pipeline de edición: Save button, guardado, dirty state, protección de sobrescritura
- x-spreadsheet en `mode: 'read'` (sin edición, sin insertar/borrar, sin paste)
- Selector de archivos limitado a `.xls` / `.XLS`

### Added
- Lectura de estilos BIFF8 planos (.xls): colores, fonts, bold, alineación
- Metadatos del archivo: column widths, row heights, freeze pane, hidden rows/cols
- Merges (Combinar y Centrar) con renderizado correcto
- Fechas normalizadas a DD/MM/YYYY
- Celdas vacías con fondo gris suave (menos contraste que el negro)
- Export a JSON y CSV conservados (solo consulta)
- Status bar indica `🔍 .xls (solo lectura)`
- Workflow de publicación dual: VS Code Marketplace + OpenVSX

### Fixed
- Colores con hex sin `#` que Canvas 2D no reconocía (se veían negros)
- Alineación de BIFF8 no exportada por SheetJS CE (merges sin centrar)
- Datos corridos una columna cuando el rango no empieza en A1
- Inyección de rowHeights que sobreescribía las celdas
- Filtro que descartaba merges con col ≥ 1
- `cell.merge` nunca se seteaba (los merges no renderizaban)
- Crash de autofilter (`filters.map` sobre undefined)

## [0.1.0] - 2026-07-30

### Added
- Initial release (visor + editor de .xls/.xlsx)
- Canvas-based spreadsheet grid (x-spreadsheet)
- Sheet tabs + dropdown
- Dark/light theme support
- Logging dedicado en Output channel

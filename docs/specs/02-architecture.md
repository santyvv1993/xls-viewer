# Architecture Decision Record: xls-viewer

> Derived from: docs/specs/01-prd.md | Status: Draft | Date: 2026-07-30

## Architecture Overview

```
┌──────────────────────────────────────────────────────────────┐
│                    VS Code Extension Host                      │
│  ┌────────────────────────────────────────────────────────┐   │
│  │                   extension.ts                          │   │
│  │  activate() → register XlsViewerProvider                │   │
│  └────────────┬───────────────────────────────────────────┘   │
│               │                                               │
│  ┌────────────▼───────────────────────────────────────────┐   │
│  │               XlsEditorProvider                         │   │
│  │  CustomEditorProvider interface                         │   │
│  │  openCustomDocument() → XlsDocument                     │   │
│  │  resolveCustomEditor() → WebviewPanel                   │   │
│  └────────────┬───────────────────────────────────────────┘   │
│               │                                               │
│  ┌────────────▼───────────────────────────────────────────┐   │
│  │               xls-bridge.ts                             │   │
│  │  SheetJS (vendored)                                     │   │
│  │  readWorkbook(path) → WorkbookData                      │   │
│  │  writeWorkbook(path, data) → void                       │   │
│  │  exportJson(data) → string                              │   │
│  │  exportCsv(data) → string                               │   │
│  └────────────┬───────────────────────────────────────────┘   │
│               │ postMessage                                   │
│               │ JSON serialization                             │
├───────────────┼───────────────────────────────────────────────┤
│  ┌────────────▼───────────────────────────────────────────┐   │
│  │              WebView (browser context)                   │   │
│  │                                                          │   │
│  │  ┌──────────────────────────────────────────────────┐    │   │
│  │  │              Toolbar (HTML/CSS)                   │    │   │
│  │  │  Save │ Export → JSON/CSV │ Undo │ Redo           │    │   │
│  │  └──────────────────────────────────────────────────┘    │   │
│  │                                                          │   │
│  │  ┌──────────────────────────────────────────────────┐    │   │
│  │  │              Sheet Tabs (HTML/CSS)                │    │   │
│  │  │  [Sheet1] [Sheet2] [Sheet3]                       │    │   │
│  │  └──────────────────────────────────────────────────┘    │   │
│  │                                                          │   │
│  │  ┌──────────────────────────────────────────────────┐    │   │
│  │  │            x-spreadsheet Grid (Canvas)            │    │   │
│  │  │  Canvas-rendered spreadsheet with:               │    │   │
│  │  │  - Cell editing, merge, borders, colors, fonts   │    │   │
│  │  │  - Virtual scrolling for large sheets            │    │   │
│  │  │  - Right-click context menu (insert/delete)      │    │   │
│  │  └──────────────────────────────────────────────────┘    │   │
│  └──────────────────────────────────────────────────────────┘   │
└──────────────────────────────────────────────────────────────┘
```

## Communication Protocol (WebView ↔ Extension Host)

```
Extension Host                              WebView
┌──────────┐                               ┌──────────┐
│          │  postMessage({                 │          │
│          │    type: 'load-workbook',      │          │
│          │    data: { sheets: [...],      │          │
│          │             activeSheet: 0 }   │          │
│          │  }) ──────────────────────────►│          │
│          │                               │          │
│          │  postMessage({                 │          │
│          │    type: 'theme-changed',      │          │
│          │    theme: 'dark' | 'light'     │          │
│          │  }) ──────────────────────────►│          │
│          │                               │          │
│          │  ◄────────────────────────────┤          │
│          │  { type: 'save',              │          │
│          │    data: { sheets: [...] }    │          │
│          │  }                            │          │
│          │                               │          │
│          │  ◄────────────────────────────┤          │
│          │  { type: 'export-json',       │          │
│          │    data: { ... }              │          │
│          │  }                            │          │
└──────────┘                               └──────────┘
```

## ADRs (Architecture Decision Records)

### ADR-1: WebView con TypeScript vanilla (sin React)

- **Context:** El WebView necesita una UI con toolbar, sheet tabs, y un grid x-spreadsheet. x-spreadsheet ya maneja el canvas, solo necesitamos HTML/CSS liviano alrededor.
- **Decision:** Usar TypeScript vanilla + HTML/CSS para el WebView. Sin React, Svelte, Vue, etc.
- **Alternatives considered:**
  - **React** — Overkill para 3 componentes (toolbar, tabs, grid). WebView de VS Code tiene CSP restrictivo que complica React DevTools.
  - **Svelte** — Más liviano que React pero agrega toolchain al build.
- **Consequences:** Cero overhead de framework. Build más simple (solo TypeScript + CSS → bundle). Menos boilerplate que React. Fácil de mantener para una UI pequeña.

### ADR-2: SheetJS instalado desde CDN oficial (vendoring)

- **Context:** El paquete `xlsx` en npm (v0.18.5) está desactualizado y tiene vulnerabilidades conocidas. SheetJS dejó de publicar a npm hace años.
- **Decision:** Descargar `xlsx-0.20.3.tgz` desde `https://cdn.sheetjs.com/` y vendorizar en el repo (`vendor/xlsx-0.20.3.tgz`). Instalar via `npm i --save file:vendor/xlsx-0.20.3.tgz`.
- **Alternatives considered:**
  - **npm install xlsx** — Versión vieja con vulnerabilidades ❌
  - **npm install @sheetjs/xlsx** — No es el paquete oficial, puede no estar actualizado ❌
  - **CDN en runtime** — Requiere red, no funciona sin conexión, VS Code webview CSP complications ❌
- **Consequences:** +5MB en el repo (tarball). Versión controlada y reproducible. Sin dependencia de disponibilidad del CDN para builds.

### ADR-3: x-spreadsheet como grid engine (no Wolf Table)

- **Context:** Necesitamos un grid interactivo canvas-based con edición, merge, colores, borders, múltiples hojas. x-spreadsheet y Wolf Table son del mismo autor, Wolf Table es el sucesor pero más verde.
- **Decision:** Usar `x-data-spreadsheet` (x-spreadsheet v15+) directamente. Tiene 14.6K⭐, está probado, MIT, API estable.
- **Alternatives considered:**
  - **Wolf Table** — Solo 77 commits, menos maduro, documentación escasa. Usar como reserva si x-spreadsheet falla.
  - **Handsontable** — Licencia no comercial, $1,090+/dev/año ❌
  - **AG Grid** — Data grid, no hoja de cálculo. No tiene merge cells nativo, no tiene sheets. ❌
- **Consequences:** x-spreadsheet está en mantenimiento mínimo (migrado a Wolf Table). Si surgen bugs, podemos forkearlo o migrar a Wolf Table. Es un riesgo asumible para Fase 1.

### ADR-4: Comunicación vía postMessage con protocolo tipado

- **Context:** Extension Host y WebView están en procesos separados. VS Code provee `Webview.postMessage()` y el handler `onDidReceiveMessage`.
- **Decision:** Definir un protocolo de mensajes tipado con TypeScript discriminated unions. Cada mensaje tiene `type: string` y `data: unknown`.
- **Alternatives considered:**
  - **VS Code `vscode.setState()` / `getState()`** — Solo para persistir estado entre recargas, no para comunicación bidireccional.
  - **File watchers** — Demasiado indirecto y lento.
- **Consequences:** Esquema simple y extensible. Tipado fuerte evita errores de serialización. Mensajes asincrónicos requieren manejo de race conditions.

### ADR-5: esbuild para bundling

- **Context:** Necesitamos compilar TypeScript del extension host y del WebView. El WebView necesita un bundle single-file (sin imports externos por CSP).
- **Decision:** Usar esbuild para ambos builds. Un script build que produce `out/extension.js` y `out/webview.js`.
- **Alternatives considered:**
  - **webpack** — Más config, más lento, más plugins. Overkill para este proyecto.
  - **tsc-only** — No bundlea el WebView (necesita módulos externos como x-spreadsheet).
  - **vite** — Bueno para web pero no necesita todo el ecosistema.
- **Consequences:** Build rápido (<1s). Config simple (~30 líneas). x-spreadsheet se bundlea dentro del WebView JS.

### ADR-6: Guardado atómico con archivo temporal

- **Context:** Si el guardado falla a mitad de escritura (corte de energía, crash), el archivo original puede quedar corrupto.
- **Decision:** Escribir primero a un archivo temporal en el mismo directorio, luego renombrar sobre el original (`fs.rename` es atómico en el mismo filesystem).
- **Alternatives considered:**
  - **Escribir directo** — Riesgo de corrupción si falla a mitad ❌
  - **Write + fsync** — Más seguro que escribir directo pero no protege contra crash durante escritura
- **Consequences:** Patrón estándar de guardado seguro. Ligeramente más lento (doble escritura). Archivos temporales se limpian automáticamente al renombrar.

## Technology Stack

| Layer | Technology | Rationale |
|-------|-----------|-----------|
| Extension language | TypeScript 5.x | VS Code standard |
| Parser/Writer | SheetJS `xlsx` v0.20.3 (vendored) | Única lib que lee/escribe .xls binario |
| Grid UI | `x-data-spreadsheet` (npm) | MIT, canvas-based, 14.6K⭐ |
| WebView | Vanilla TypeScript + HTML/CSS | Sin framework, liviano |
| Build | esbuild (local), `vsce` (package) | Rápido, single-file bundle |
| Extension API | `CustomEditorProvider` | Estándar para editores visuales |

## Data Model

### WorkbookData (puente entre SheetJS y WebView)

```typescript
interface WorkbookData {
  sheets: SheetData[];
  activeSheet: number; // index
  fileName: string;
}

interface SheetData {
  name: string;
  rows: CellData[][]; // rows[rowIndex][colIndex]
  merges: MergeRange[];
}

interface CellData {
  value: string | number | boolean | null;
  // Formatting (x-spreadsheet format):
  style?: {
    bold?: boolean;
    italic?: boolean;
    underline?: boolean;
    color?: string;        // hex
    bgColor?: string;      // hex
    align?: 'left' | 'center' | 'right';
    valign?: 'top' | 'middle' | 'bottom';
    fontSize?: number;
    fontName?: string;
    border?: BorderStyle;
    textWrap?: boolean;
  };
}

interface MergeRange {
  row: number;      // start row
  col: number;      // start col
  rowspan: number;  // rows covered
  colspan: number;  // cols covered
}
```

### Mensajes del protocolo

```typescript
type Message =
  // Host → WebView
  | { type: 'load-workbook'; data: WorkbookData }
  | { type: 'theme-changed'; data: { theme: 'dark' | 'light' } }
  | { type: 'save-success' }
  | { type: 'save-error'; data: { message: string } }
  | { type: 'show-loading'; data: { message: string } }
  | { type: 'hide-loading' }

  // WebView → Host
  | { type: 'save'; data: { sheets: SheetData[]; activeSheet: number } }
  | { type: 'export-json'; data: { sheetIndex?: number } }
  | { type: 'export-csv'; data: { sheetIndex?: number } }
  | { type: 'editor-ready' }
  | { type: 'dirty-changed'; data: { isDirty: boolean } };
```

## Component Tree

```
XlsViewerProvider (extension.ts)
├── XlsDocument (CustomDocument)
│   └── filePath: string
│   └── workbook: WorkBook (SheetJS)
│
├── WebviewPanel
│   ├── webview.html (shell)
│   ├── webview.js (bundle)
│   │   ├── SpreadsheetApp (main controller)
│   │   │   ├── Toolbar (save, export, etc.)
│   │   │   ├── SheetTabs (tab bar)
│   │   │   └── SpreadsheetGrid (x-spreadsheet wrapper)
│   └── media/
│       ├── styles.css
│       └── icons.svg
│
└── XlsBridge (helper)
    ├── parseWorkbook(filePath) → WorkbookData
    ├── writeWorkbook(filePath, data) → void
    ├── exportToJson(data) → string
    └── exportToCsv(data) → string
```

## File Structure

```
xls-viewer/
├── .github/workflows/publish.yml
├── vendor/
│   └── xlsx-0.20.3.tgz            # SheetJS vendored
├── media/
│   ├── styles.css                  # WebView styles
│   └── icons.svg                   # Toolbar icons
├── src/
│   ├── extension.ts                # Entry point, activation
│   ├── editor.ts                   # XlsEditorProvider
│   ├── document.ts                 # XlsDocument
│   ├── xls-bridge.ts              # SheetJS adapter
│   ├── protocol.ts                 # Message types
│   ├── webview/
│   │   ├── app.ts                  # WebView entry point
│   │   ├── app.css                 # WebView-specific styles
│   │   ├── toolbar.ts             # Toolbar UI
│   │   ├── sheet-tabs.ts          # Sheet tabs UI
│   │   ├── spreadsheet-grid.ts    # x-spreadsheet wrapper
│   │   └── messaging.ts           # postMessage helpers
│   └── test/
│       ├── xls-bridge.test.ts
│       └── fixtures/              # .xls and .xlsx test files
├── build.js                        # esbuild config
├── package.json
├── tsconfig.json
├── README.md
└── CHANGELOG.md
```

## Constraints

- **CSP Restriction:** VS Code WebViews bloquean eval(), inline scripts, y requests a dominios externos. x-spreadsheet debe bundlearse en el JS del WebView.
- **File size limit:** SheetJS en memoria. Para .xls > 10MB puede usar 100-200MB de heap. No es problema para casos de uso típicos (reportes bancarios <5MB).
- **x-spreadsheet API:** Recibe datos como `[[value, value, ...], ...]` (arreglo de filas). El formato se aplica por celda individual. No soporta importación directa de formatting desde .xls — el formato se aplica programáticamente después de cargar datos.
- **No ejecución de fórmulas:** SheetJS parsea fórmulas como string `"=SUM(A1:A10)"`. x-spreadsheet tiene su propio engine de fórmulas limitado. Para Fase 1 mostramos la fórmula como texto.
- **Single-file WebView:** VS Code recomienda que el WebView sea un solo HTML con CSS/JS inline o referenciado como recursos locales via `webview.asWebviewUri()`.

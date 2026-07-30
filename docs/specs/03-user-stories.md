# User Stories: xls-viewer

> Derived from: docs/specs/01-prd.md | Priority key: P0=must, P1=should, P2=nice

## Story Map

```
Epic: xls-viewer — VS Code Extension for .xls/.xlsx
├── P0: US-1 — Abrir archivos .xls / .xlsx con editor visual
├── P0: US-2 — Navegar entre hojas del workbook
├── P0: US-3 — Ver contenido de celdas en el grid
├── P0: US-4 — Editar valores de celda inline
├── P0: US-5 — Guardar cambios al archivo original
├── P0: US-6 — Editar formato básico (font, color, merge, borders)
├── P1: US-7 — Insertar y eliminar filas/columnas
├── P1: US-8 — Exportar a JSON
├── P1: US-9 — Exportar a CSV
├── P2: US-10 — Tema oscuro/claro sincronizado con VS Code
├── P2: US-11 — Mensajes de error claros para archivos inválidos
└── P2: US-12 — Feedback de carga para archivos grandes
```

## Stories

### US-1: Abrir archivos .xls / .xlsx con editor visual

- **Priority:** P0
- **As a** developer
- **I want** que al abrir un archivo `.xls` o `.xlsx` en VS Code se abra automáticamente un editor visual tipo hoja de cálculo
- **So that** pueda ver el contenido sin instalar Excel ni usar extensiones pesadas

**Acceptance Criteria (EARS):**
- WHEN the user opens an `.xls` or `.xlsx` file in VS Code THEN the extension SHALL activate and display a WebView with a spreadsheet grid
- WHEN the file is opened THEN SheetJS SHALL parse the file and produce a workbook object
- IF SheetJS fails to parse the file (corrupt format) THEN the WebView SHALL display a clear error message "No se pudo abrir el archivo: [razón]"
- The extension shall register as the default editor for `.xls` and `.xlsx` file extensions

**Dependencies:** none

---

### US-2: Navegar entre hojas del workbook

- **Priority:** P0
- **As a** developer
- **I want** ver todas las hojas del workbook en tabs y poder cambiar entre ellas
- **So that** pueda explorar el contenido completo del archivo

**Acceptance Criteria (EARS):**
- WHEN the workbook is loaded THEN the WebView SHALL show a tab bar with the name of each sheet (e.g., "Sheet1", "Sheet2", "Data")
- WHEN the user clicks a sheet tab THEN the grid SHALL switch to display that sheet's cells
- WHILE a sheet is displayed, the tab for that sheet SHALL be visually highlighted as active
- IF the workbook has only 1 sheet THEN the tab bar SHALL still be visible

**Dependencies:** US-1

---

### US-3: Ver contenido de celdas en el grid

- **Priority:** P0
- **As a** developer
- **I want** ver los valores de todas las celdas del libro en un grid con cabeceras de fila (1, 2, 3…) y columna (A, B, C…)
- **So that** pueda entender la estructura de los datos

**Acceptance Criteria (EARS):**
- WHEN a sheet is loaded THEN the grid SHALL display column headers A, B, C… and row headers 1, 2, 3…
- WHEN a cell contains a string number, or date value THEN the grid SHALL display that value in the corresponding cell
- WHEN a cell is empty THEN the grid SHALL display an empty cell (not an error string)
- The grid shall support scrolling to navigate beyond the visible viewport
- WHERE the sheet has more than 1000 rows THEN the grid SHALL use virtual scrolling so only visible rows consume DOM resources

**Dependencies:** US-2

---

### US-4: Editar valores de celda inline

- **Priority:** P0
- **As a** developer
- **I want** hacer doble-click en una celda, cambiar su valor, y confirmar con Enter/Tab
- **So that** pueda corregir datos sin abrir Excel

**Acceptance Criteria (EARS):**
- WHEN the user double-clicks a cell THEN the cell SHALL enter edit mode (cursor visible, current value selected)
- WHEN the user types a new value and presses Enter THEN the cell SHALL update AND focus SHALL move to the cell below
- WHEN the user types a new value and presses Tab THEN the cell SHALL update AND focus SHALL move to the cell to the right
- WHEN the user presses Escape while editing THEN the edit SHALL be cancelled and the original value restored
- WHEN any cell value changes THEN the workbook SHALL be marked as "dirty" (unsaved changes indicator)

**Dependencies:** US-3

---

### US-5: Guardar cambios al archivo original

- **Priority:** P0
- **As a** developer
- **I want** presionar Ctrl+S y que los cambios se guarden en el archivo original
- **So that** no pierda mi trabajo

**Acceptance Criteria (EARS):**
- WHEN the user presses Ctrl+S (or Cmd+S) AND there are unsaved changes THEN the extension SHALL serialize the workbook via SheetJS and write to the original file path
- WHILE saving, a status bar message SHALL show "Guardando…"
- WHEN the save completes successfully THEN the dirty indicator SHALL be cleared
- IF the file is locked by another program THEN the extension SHALL show an error "No se pudo guardar: el archivo está siendo usado por otro programa"
- The extension shall use atomic write: write to a temporary file first, then rename over the original

**Dependencies:** US-4

---

### US-6: Editar formato básico de celdas

- **Priority:** P0
- **As a** developer
- **I want** cambiar formato de celdas: negrita, color de texto, color de fondo, bordes, merge, alineación
- **So that** pueda organizar visualmente los datos

**Acceptance Criteria (EARS):**
- The toolbar shall include buttons for: bold, italic, underline, text color, fill color, borders, merge cells, horizontal alignment (left/center/right), text wrapping
- WHEN the user selects a cell range and clicks "Merge cells" THEN the selected cells SHALL be merged into one
- WHEN the user applies formatting to a cell THEN the change SHALL be tracked as dirty
- WHERE formatting is applied and the file is later saved as .xlsx THEN SheetJS SHALL attempt to preserve basic formatting in the output

**Dependencies:** US-5

**Notes:** x-spreadsheet soporta merge, font, color, borders, alignment, text wrapping nativamente. Para .xls la preservación de formato al guardar es limitada — los valores se guardan correctamente pero el formato visual puede simplificarse.

---

### US-7: Insertar y eliminar filas/columnas

- **Priority:** P1
- **As a** developer
- **I want** insertar nuevas filas/columnas y eliminar las existentes desde el menú contextual del grid
- **So that** pueda reestructurar los datos

**Acceptance Criteria (EARS):**
- WHEN the user right-clicks a row header THEN a context menu SHALL show "Insert row above", "Insert row below", "Delete row"
- WHEN the user right-clicks a column header THEN a context menu SHALL show "Insert column left", "Insert column right", "Delete column"
- WHEN the user inserts a row/column THEN the grid SHALL add it AND the workbook SHALL be marked dirty
- WHEN the user deletes a row/column THEN the grid SHALL remove it AND its data SHALL be discarded AND the workbook SHALL be marked dirty

**Dependencies:** US-6

---

### US-8: Exportar a JSON

- **Priority:** P1
- **As a** developer
- **I want** exportar la hoja activa (o todo el workbook) a un archivo JSON
- **So that** pueda procesar los datos con scripts

**Acceptance Criteria (EARS):**
- WHEN the user clicks "Export → JSON" in the toolbar THEN a file save dialog SHALL open
- WHEN the user selects a destination AND confirms THEN the extension SHALL write a JSON file with the structure `{"sheetName": [{"A1": "value", "B1": "value", ...}, ...]}`
- WHERE the user selects "Export all sheets" THEN the JSON SHALL include all sheets in the workbook

**Dependencies:** US-5

---

### US-9: Exportar a CSV

- **Priority:** P1
- **As a** developer
- **I want** exportar la hoja activa a CSV
- **So that** pueda usar los datos en pipelines de datos o herramientas externas

**Acceptance Criteria (EARS):**
- WHEN the user clicks "Export → CSV" in the toolbar THEN a file save dialog SHALL open
- WHEN the user selects a destination AND confirms THEN the extension SHALL write a CSV file with comma delimiter and UTF-8 encoding
- The CSV shall include the header row with column letters A, B, C…
- WHERE the user selects "Export all sheets" THEN one CSV file per sheet SHALL be generated

**Dependencies:** US-5

---

### US-10: Tema oscuro/claro sincronizado con VS Code

- **Priority:** P2
- **As a** developer
- **I want** que el editor visual use los mismos colores que mi theme de VS Code (dark/light)
- **So that** no me lastime los ojos al cambiar entre edición de código y spreadsheet

**Acceptance Criteria (EARS):**
- WHEN the extension loads THEN it SHALL detect the current VS Code theme (dark or light) via `vscode.window.activeColorTheme`
- WHEN the user changes the VS Code theme WHILE the WebView is open THEN the WebView SHALL update its styles to match within 1 second
- The grid background, text, and toolbar SHALL use colors consistent with the VS Code theme

**Dependencies:** US-5

---

### US-11: Mensajes de error claros para archivos inválidos

- **Priority:** P2
- **As a** developer
- **I want** ver un mensaje claro si el archivo no se puede abrir (corrupto, encriptado no soportado, formato desconocido)
- **So that** sepa qué pasó y qué hacer

**Acceptance Criteria (EARS):**
- IF SheetJS throws a parsing error THEN the WebView SHALL display the error message in a visible banner (not just console.error)
- IF the file uses unsupported encryption (not XOR) THEN the WebView SHALL show "Este archivo está protegido con un método de encriptación no soportado"
- IF the file is 0 bytes THEN the WebView SHALL show "El archivo está vacío"
- IF the file extension is not .xls or .xlsx THEN the extension SHALL NOT activate (ignore the file)

**Dependencies:** US-1

---

### US-12: Feedback de carga para archivos grandes

- **Priority:** P2
- **As a** developer
- **I want** ver un indicador de carga mientras el archivo se está parseando, especialmente si es grande
- **So that** sepa que la extensión está trabajando y no se congeló

**Acceptance Criteria (EARS):**
- WHILE SheetJS is parsing a file THE WebView SHALL display a spinner or loading message "Abriendo archivo…"
- WHEN parsing completes THEN the loading indicator SHALL be replaced by the grid
- IF parsing takes more than 5 seconds THEN the loading indicator SHALL also show the filename being parsed

**Dependencies:** US-1

## Story Splitting Rules Applied
- [x] Vertical slices (UI → logic → file I/O), not horizontal layers
- [x] Each story independently shippable
- [x] No story depends on a lower-priority story (P0 stories form the MVP)
- [x] P0 stories form the MVP: open → navigate → view → edit → save → format

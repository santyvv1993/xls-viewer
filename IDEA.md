# xls-viewer

Extensión para VS Code para **visualización de archivos .xls legacy** (Excel 97-2004, formato binario BIFF8).

**Enfoque**: SOLO consulta/visualización. Sin edición, sin escritura — el archivo original nunca se modifica. Seguro para datos de producción.

**Por qué**: el formato .xls binario solo lo lee SheetJS (open-source), y nadie escribe estilos en .xls gratis. En lugar de editar (con pérdida de formato), se lee con fidelidad y se exporta a JSON/CSV si hace falta.

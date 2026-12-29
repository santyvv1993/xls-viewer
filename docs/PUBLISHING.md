# Publicar XLS Viewer (VS Code Marketplace + Open VSX)

Guía corta de lo que hay que tener configurado una sola vez y de lo que se llena al correr el
workflow `Publish Extension` (`.github/workflows/publish.yml`).
Actualizado: 2026-12-29.

## 1. Preparación (una sola vez)

| Qué | Dónde | Valor |
|---|---|---|
| Secret `OPEN_VSX_TOKEN` | GitHub → Settings → Secrets and variables → Actions | token de https://open-vsx.org/user-settings/tokens |
| Trusted Publishing (Marketplace) | https://marketplace.visualstudio.com/manage → publisher **santyvv** → *Trusted Publishing* → *Create* | Owner `santyvv1993`, repository `xls-viewer`, workflow `publish.yml`, environment vacío |

El secret `VSCE_PAT` **ya no se usa**: los PAT globales de Azure DevOps se retiraron el
2026-12-01. El workflow publica con `vsce publish --oidc` y `permissions: id-token: write`.
Si la policy de Trusted Publishing no existe, el paso falla al pedir el token OIDC.

## 2. Datos que se llenan al lanzar el workflow

Actions → **Publish Extension** → *Run workflow*:

| Input | Valor para una estable | Nota |
|---|---|---|
| `version` | `0.2.1` (la del `package.json`) | `major.minor.patch`, sin `v`; el workflow la aplica con `npm pkg set` |
| `pre_release` | `false` | una pre-release NO reemplaza a la estable publicada |
| `push_changes` | `true` | commitea versión, CHANGELOG y README |
| `create_tag` | `true` | tag `v<version>` + GitHub Release con el VSIX |
| `publish_vscode_marketplace` | `true` | |
| `publish_open_vsx` | `true` | |
| `auth` | `oidc` | `pat` queda sólo como salida de emergencia |
| `vsix_path` | *(vacío)* | el workflow empaqueta; úsalo para republicar un VSIX ya hecho |

## 3. Antes de lanzarlo (local)

```bash
npm ci
npm run verify                 # tsc --noEmit + build esbuild (extensión y webview)
npx @vscode/vsce package       # genera xls-viewer-<version>.vsix
unzip -p xls-viewer-<version>.vsix extension/package.json   # metadata dentro del paquete
```

## 4. Verificar después de publicar

- https://marketplace.visualstudio.com/items?itemName=santyvv.xls-viewer
- https://open-vsx.org/extension/santyvv/xls-viewer

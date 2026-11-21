# Project Stack

> Declared during `land:` on 2026-11-21. Edit directly when languages/versions change, no regen needed.
> Phase CODE reads this file as SSOT for stack-specific idioms.
> Versions are the newest Node.js LTS line and the latest stable release of each package on npm, checked on 2026-11-21. Since Epic 1, `package.json` holds the installed ranges.

## Languages

### Backend

- `Node.js@26 LTS`: runtime of the proxy and the settings server. 26.x is the newest LTS line (v26.13.1). The dev machine runs v26.13.1, upgraded globally through winget during Epic 1. The published package declares `engines.node >=24.12`, and `@types/node` follows that floor. Type stripping, which runs `.ts` files directly, is stable since v24.12.0, but Node refuses it inside `node_modules`, so the package ships compiled JavaScript.
- `TypeScript@7.0`: typed superset for the server and the settings page. 7.0 is the current release on `typescriptlang.org/docs/`, and 7.1 is in beta.
- `Hono@4.13`: HTTP routes for the proxy endpoints and the settings API. `@hono/node-server@2.1` runs it on Node.

### Frontend

- `React@19.3`: the settings page, a single-page app.
- `Vite@8.3`: builds the settings page into static files that the npm package ships, so installing the package downloads no build tool.
- `Tailwind CSS@4.3`: styles.
- `shadcn/ui`: component layer, set up by the Epic 5 task that builds the settings page shell.

### Data

- _(none)_

### Scripts

- `Biome@2.6`: formatter and linter. `typescript-eslint` does not run on TypeScript 7.0, as `simulador-reforma-tributaria` records in its `stack.md`.
- `Vitest@5.1`: test runner.

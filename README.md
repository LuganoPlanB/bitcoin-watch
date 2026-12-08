# Bitcoin Watch

A topic-first Bitcoin protocol research index. [PRODUCT.md](PRODUCT.md) describes the reader and curation model; [DESIGN.md](DESIGN.md) defines the reading surfaces.

## Local build and preview

Use Node.js 20 or newer. The build, preview and tests use Node's standard library; no dependency installation, credentials or network access are required.

```sh
npm run build:fixture
npm run preview
```

Open <http://127.0.0.1:8080/>. Set `PORT=8081` to choose another local port. Stop the preview with Ctrl+C. You can also open `_site/index.html` directly in a browser.

`npm run build` is the same offline build. It reads the fixed editorial fixture at `data/bitcoin-watch.json` and emits the complete site into **`_site/`**, replacing any previous output. Generated paths must match the explicit `publish-files.json` allowlist. Serve or publish only `_site/`, never the repository root. The current foundation emits one `index.html`; its featured topic is Post Quantum Security. It contains no live source observations.

```sh
npm test
```

The focused suite builds twice in fresh source trees and compares every output byte, verifies fixture validation and escaping, exercises the local preview, and checks automation/output isolation with credentials removed and outbound TCP disabled for the build.

## Automation boundary

The only active workflow definition is manual fixture verification scoped to `LuganoPlanB/bitcoin-watch`, with read-only repository permission and no deployment. No Actions setting is enabled by this change. [The isolation audit](legacy/README.md) records where inherited workflows, API functions and ownership files are preserved. Other inherited source is excluded from the build. Collection, publishing destinations and search pings are deferred to a separate release decision.

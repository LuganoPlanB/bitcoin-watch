# Bitcoin Watch

A topic-first Bitcoin protocol research index. [PRODUCT.md](PRODUCT.md) describes the reader and curation model; [DESIGN.md](DESIGN.md) defines the reading surfaces.

## Local build and preview

Use Node.js 20 or newer. The build, preview and tests use Node's standard library; no dependency installation, credentials or network access are required.

```sh
npm run build:fixture
npm run preview
```

Open <http://127.0.0.1:8080/>. Set `PORT=8081` to choose another local port. Stop the preview with Ctrl+C. You can also open `_site/index.html` directly in a browser.

`npm run build` is the same offline build. It reads site metadata at `data/bitcoin-watch.json` and curated Markdown in `content/topics/`, then emits the complete site into **`_site/`**, replacing any previous output after validation. Serve or publish only `_site/`, never the repository root. The homepage and dossiers contain no live source observations. The featured topic is selected by its stable `featuredTopicId` in the site metadata; its title, question and curator come from Markdown.

Generated paths must match the explicit `publish-files.json` allowlist. Its sole topic template, `topics/{topic-id}/index.html`, expands only to validated topic IDs from regular Markdown files in `content/topics/`. It is not a filesystem wildcard. A second dossier needs only a new Markdown file; it cannot add scripts, inherited assets or arbitrary output paths. The current dossier is <http://127.0.0.1:8080/topics/post-quantum-security/>. The stylesheet and self-hosted Inter font/license are explicit static entries; [brand provenance](docs/brand-provenance.md) records their pinned source.

```sh
npm test
```

The suite builds twice in fresh source trees and compares every output byte, rehearses Markdown-only contributions and local topic previews, verifies validation and escaping, and checks automation/output isolation with credentials removed and outbound TCP disabled for the build.

## Curate a dossier

Read [CONTRIBUTING.md](CONTRIBUTING.md) for the Markdown contract and pull-request preview steps. Copy [docs/topic-example.md](docs/topic-example.md) into `content/topics/` to add a topic. Source order and notes live in that file; importer hints do not fetch data. Draft entries stay in the Markdown and are omitted entirely from generated pages.

## Browser verification

With a preinstalled Chrome/Chromium executable and an authorized evidence directory, run the optional native UI gate after building:

```sh
npm run build:fixture
UI_EVIDENCE_DIR=/absolute/path/to/evidence BROWSER_EXECUTABLE=/usr/bin/google-chrome npm run test:ui
```

This opens a fresh temporary profile with Chrome's sandbox enabled. It captures the homepage and dossier at 390/1440 CSS pixels, 100%/200% root text size (computed 16/32px), and light/dark system appearance. Viewport size and device pixel scale remain fixed when enlarging text. The evidence directory receives full-page PNGs, enlarged-phone focus captures and `matrix.json` with image hashes, observed layout, keyboard focus and link destinations. Profiles and the local test server are cleaned up afterward.

The gate serves only `_site/`. It checks keyboard activation of each approved source URL against an offline destination fixture at the browser request boundary; it does not fetch or verify upstream page content or availability. Ordinary `npm test` and the build remain browser-independent and offline.

## Automation boundary

The only active workflow definition is manual fixture verification scoped to `LuganoPlanB/bitcoin-watch`, with read-only repository permission and no deployment. No Actions setting is enabled by this change. [The isolation audit](legacy/README.md) records where inherited workflows, API functions and ownership files are preserved. Other inherited source is excluded from the build. Collection, publishing destinations and search pings are deferred to a separate release decision.
